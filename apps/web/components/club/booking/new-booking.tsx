"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Alert, Button, Checkbox, Label, Skeleton } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { BranchPicker, DayPicker, GroupedServicePicker, Totals, VehiclePicker } from "./pickers";
import { useDropOff } from "@/components/bookings/drop-off";
import {
  NoTimes,
  PickedStart,
  StartProblem,
  TimeGrid,
  TimesSkeleton,
  useDayNav,
  useStartChoice,
} from "@/components/start-times";
import { BottomBar, BranchContact, Section } from "@/components/club/parts";
import { TermsLink, useBookingTerms, useDepositWords } from "@/components/deposit-rules";
import { useVoucherValue } from "@/components/club/voucher-card";
import { ProblemState, ScreenProblem } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { VehicleLine } from "@/components/vehicle-line";
import { api, dataOrThrow, problemFields, problemInfo } from "@/lib/api/browser";
import { mytDay } from "@/lib/board";
import { usePublicCatalogue } from "@/lib/catalogue";
import { DETAILING_COMPANY, HOME_KEY, isOwned, localName, vehicleName, VOUCHERS_KEY } from "@/lib/club";
import type { BookingOptions, ClubBranch, GarageVehicle } from "@/lib/club";
import { formatDay, formatRm, intlLocale } from "@/lib/format";
import { readHandoff } from "@/lib/handoff";
import type { Handoff, SearchParams } from "@/lib/handoff";
import { serviceName } from "@/lib/public-site";

export function NewBooking({ search }: { search: SearchParams }) {
  const t = useTranslations("club");
  const tStates = useTranslations("states");
  const handoff = useMemo(() => readHandoff(search), [search]);
  const vehicles = useQuery({
    queryKey: ["club", "vehicles"],
    queryFn: () => dataOrThrow(api.GET("/api/club/vehicles")),
  });
  const branches = useQuery({
    queryKey: ["club", "branches"],
    queryFn: () => dataOrThrow(api.GET("/api/club/branches")),
  });
  const clock = useQuery({ queryKey: ["clock"], queryFn: () => dataOrThrow(api.GET("/api/public/clock")) });

  const queries = [vehicles, branches, clock];
  const failed = queries.find((q) => q.isError);
  let body;
  if (failed) {
    body = <ProblemState error={failed.error} onRetry={() => queries.forEach((q) => q.isError && void q.refetch())} />;
  } else if (!vehicles.data || !branches.data || !clock.data) {
    body = <PageSkeleton label={tStates("loading")} rows={4} />;
  } else if (vehicles.data.vehicles.length === 0) {
    body = <EmptyState title={t("garage.emptyTitle")} body={t("garage.emptyBody")} />;
  } else {
    body = (
      <BookingForm
        vehicles={vehicles.data.vehicles}
        branches={branches.data.branches}
        today={mytDay(clock.data.now)}
        handoff={handoff}
      />
    );
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("booking.title")}</h1>
        <p className="text-sm text-muted">{t("booking.lead")}</p>
      </div>
      {body}
    </>
  );
}

// a car from the link, else one of the size the public site priced, else the only one there is
function firstVehicle(vehicles: GarageVehicle[], handoff: Handoff) {
  const owned = vehicles.filter(isOwned);
  const byId = owned.find((v) => v.id === handoff.vehicle);
  if (handoff.vehicle) return byId?.id ?? null;
  const bySize = handoff.size && owned.find((v) => v.sizeClass === handoff.size);
  return bySize ? bySize.id : owned.length === 1 ? owned[0]!.id : null;
}

const firstBranch = (branches: ClubBranch[], handoff: Handoff) =>
  branches.find((b) => b.id === handoff.branch || b.code.toLowerCase() === handoff.branch)?.id ??
  (branches.length === 1 ? branches[0]!.id : null);

type Props = { vehicles: GarageVehicle[]; branches: ClubBranch[]; today: string; handoff: Handoff };

function BookingForm({ vehicles, branches, today, handoff }: Props) {
  const t = useTranslations("club.booking");
  const tTimes = useTranslations("times");
  const tSizes = useTranslations("club.sizes");
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const dropOff = useDropOff();
  const [vehicleId, setVehicleId] = useState(() => firstVehicle(vehicles, handoff));
  const [chosenBranch, setChosenBranch] = useState(() => firstBranch(branches, handoff));
  const [codes, setCodes] = useState(handoff.services);
  // a day from the link only counts if it hasn't passed on the Demo Clock
  const { date, weekStart, setWeekStart, goTo } = useDayNav(
    today,
    handoff.day && handoff.day > today ? handoff.day : today,
  );
  const [termsOk, setTermsOk] = useState(false);
  // a section stays open while it's being changed; a finished one folds to a line
  const [open, setOpen] = useState<Record<Part, boolean>>({ car: false, branch: false, services: true, time: false });
  const [justDone, setJustDone] = useState<Part | null>(null);
  // arrow keys pick as they move through a radio group, so a pick by arrows leaves its section open
  const byKeys = useRef(false);
  const openPart = (part: Part) => setOpen((o) => ({ ...o, [part]: true }));
  const finish = (...parts: Part[]) => {
    const part = parts.at(-1)!;
    if (byKeys.current) return openPart(part);
    setOpen((o) => ({ ...o, ...Object.fromEntries(parts.map((p) => [p, false])) }));
    setJustDone(part);
  };

  // with no Branch picked, the server answers for the last one the Member used, or a 400 before their first
  const optionsQuery = useQuery({
    queryKey: ["club", "booking-options", chosenBranch ?? "last-used", vehicleId],
    enabled: !!vehicleId,
    queryFn: async () => {
      try {
        return await dataOrThrow(
          api.GET("/api/club/booking/options", {
            params: {
              query: chosenBranch ? { branchId: chosenBranch, vehicleId: vehicleId! } : { vehicleId: vehicleId! },
            },
          }),
        );
      } catch (error) {
        if (!chosenBranch && noBranchYet(error)) return null;
        throw error;
      }
    },
  });
  const lastUsed = chosenBranch ? null : (optionsQuery.data?.lastBranchId ?? null);
  const branchId = chosenBranch ?? lastUsed;
  const options = (branchId && optionsQuery.data) || undefined;
  const optionsError = optionsQuery.error;
  const picked = options ? options.services.filter((s) => codes.includes(s.code)) : [];
  const pickedIds = picked.map((s) => s.id);
  const notOffered = options ? codes.filter((c) => !options.services.some((s) => s.code === c)) : [];
  const unmet = options
    ? options.addOnRules.requires.filter(
        (r) => pickedIds.includes(r.serviceId) && !r.anyOf.some((id) => pickedIds.includes(id)),
      )
    : [];
  const timesWanted = !!options && pickedIds.length > 0 && unmet.length === 0;

  const availability = useQuery({
    queryKey: ["club", "availability", branchId, vehicleId, pickedIds, date],
    enabled: timesWanted,
    queryFn: () =>
      dataOrThrow(
        api.GET("/api/club/booking/availability", {
          params: { query: { branchId: branchId!, vehicleId: vehicleId!, serviceIds: pickedIds, date } },
        }),
      ),
  });
  const { start, setStart, chosen, gone, onRefused } = useStartChoice(availability.data?.starts, [
    "club",
    "availability",
  ]);
  const needsTerms = !!options?.terms && !options.terms.acceptedAt;

  const book = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/club/bookings", {
          body: {
            branchId: branchId!,
            vehicleId: vehicleId!,
            serviceIds: pickedIds,
            start: chosen!.start,
            ...(needsTerms ? { acceptTermsVersion: options!.terms!.version } : {}),
          },
        }),
      ),
    onSuccess: (booking) => {
      void queryClient.invalidateQueries({ queryKey: HOME_KEY });
      router.push(booking.checkoutId ? `/pay/${booking.checkoutId}` : `/bookings/${booking.id}?booked=1`);
    },
    onError: onRefused,
  });

  const pickDay = (day: string) => {
    goTo(day);
    setStart(null);
  };

  // picking a Service drops any other from a group the server says can't be mixed
  const pick = (next: string[]) => {
    const added = next.find((c) => !codes.includes(c));
    const addedId = options?.services.find((s) => s.code === added)?.id;
    const clashes = new Set(
      (options?.addOnRules.atMostOne ?? [])
        .filter((group) => addedId && group.includes(addedId))
        .flat()
        .filter((id) => id !== addedId),
    );
    const keep = next.filter((c) => !clashes.has(options?.services.find((s) => s.code === c)?.id ?? ""));
    setCodes([...notOffered, ...keep]);
    setStart(null);
  };

  const vehicle = vehicles.find((v) => v.id === vehicleId);
  const pickedBranch = branches.find((b) => b.id === branchId);
  const branch = pickedBranch ?? options?.branch;
  const deposit = availability.data?.depositSen ?? 0;
  const needed = unmet[0] ? unmet[0].anyOf.flatMap((id) => options?.services.find((s) => s.id === id) ?? []) : [];
  const onlyFix = needed.length === 1 ? needed[0]! : null;
  const steps: [missing: boolean, hint: string, part: Part | null][] = [
    [!vehicleId, t("next.car"), "car"],
    [!branchId, t("next.branch"), "branch"],
    [pickedIds.length === 0, t("next.service"), "services"],
    [
      unmet.length > 0,
      t("next.addOn", {
        options: new Intl.ListFormat(intlLocale(locale), { type: "disjunction" }).format(
          needed.map((s) => localName(s.name, locale)),
        ),
      }),
      "services",
    ],
    [!chosen, t("next.time"), "time"],
    [needsTerms && !termsOk, t("next.terms"), null],
  ];
  const [, next = null, nextPart = null] = steps.find(([missing]) => missing) ?? [];
  // once everything's picked, the bar says what the button is about to charge
  const dueNow = (a: { estimatedTotalSen: number; depositSen: number }) =>
    a.depositSen > 0
      ? t("payNow", { total: formatRm(a.estimatedTotalSen, locale), deposit: formatRm(a.depositSen, locale) })
      : t("totalOnly", { total: formatRm(a.estimatedTotalSen, locale) });
  const busy = book.isPending || book.isSuccess;
  const canSubmit = next === null && !busy;
  const findingLastUsed = !chosenBranch && !!vehicleId && optionsQuery.isPending;
  const servicesDone = !open.services && picked.length > 0 && unmet.length === 0;
  const insideCutoff =
    !!chosen && !!availability.data && Date.parse(chosen.start) <= Date.parse(availability.data.changeViaBranchBefore);

  return (
    <div
      className="contents"
      onKeyDownCapture={(e) => (byKeys.current = e.key.startsWith("Arrow"))}
      onPointerDownCapture={() => (byKeys.current = false)}
    >
      <Step
        title={t("vehicle")}
        anchor={ANCHOR.car}
        done={!open.car && vehicle && <VehicleLine vehicle={{ ...vehicle, sizeClass: undefined }} />}
        focusChange={justDone === "car"}
        onChange={() => openPart("car")}
      >
        <VehiclePicker
          label={t("vehicle")}
          vehicles={vehicles}
          value={vehicleId}
          onChange={(id) => {
            if (lastUsed) setChosenBranch(lastUsed);
            setVehicleId(id);
            setStart(null);
            finish("car");
          }}
          onRepick={() => finish("car")}
        />
      </Step>

      <Step
        title={t("branch")}
        anchor={ANCHOR.branch}
        done={!open.branch && branch && localName(branch.name, locale)}
        focusChange={justDone === "branch"}
        onChange={() => openPart("branch")}
      >
        {findingLastUsed ? (
          <Skeleton className="h-24 w-full rounded-[var(--radius)]" />
        ) : (
          <BranchPicker
            branches={branches}
            value={branchId}
            onChange={(id) => {
              setChosenBranch(id);
              setStart(null);
              finish("branch");
            }}
            onRepick={() => {
              setChosenBranch(branchId);
              finish("branch");
            }}
          />
        )}
      </Step>

      {notOffered.length > 0 && branch && <NotOffered codes={notOffered} branch={branch} />}

      <Step
        title={t("services")}
        anchor={ANCHOR.services}
        done={
          servicesDone && new Intl.ListFormat(intlLocale(locale)).format(picked.map((s) => localName(s.name, locale)))
        }
        onChange={() => openPart("services")}
      >
        {optionsError ? (
          <ScreenProblem messages="club.booking" error={optionsError} onRetry={() => void optionsQuery.refetch()} />
        ) : !vehicleId || !branchId ? (
          findingLastUsed ? (
            <Skeleton className="h-40 w-full rounded-[var(--radius)]" />
          ) : (
            <p className="text-sm text-muted">{t("pickCarAndBranch")}</p>
          )
        ) : !options ? (
          <Skeleton className="h-40 w-full rounded-[var(--radius)]" />
        ) : (
          <>
            {vehicle && isOwned(vehicle) && (
              <p className="text-sm text-muted">
                {t("sizeGuide", { car: vehicleName(vehicle), size: tSizes(options.sizeClass) })}
              </p>
            )}
            <GroupedServicePicker
              services={options.services}
              value={picked.map((s) => s.code)}
              onChange={pick}
              under={(id) => {
                const rule = unmet.find((r) => r.serviceId === id);
                return rule && <AddOnNeeds rule={rule} options={options} onAdd={(code) => pick([...codes, code])} />;
              }}
            />
          </>
        )}
      </Step>

      {options && pickedIds.length === 0 && <p className="text-sm text-muted">{t("pickService")}</p>}

      {timesWanted && (
        <>
          {chosen && !open.time ? (
            <Step
              title={tTimes("time")}
              done={
                <>
                  <span>{formatDay(mytDay(chosen.start), locale)}</span> ·{" "}
                  <span>{dropOff(chosen.start, chosen.readyAt, "time")}</span>
                </>
              }
              focusChange={justDone === "time"}
              onChange={() => openPart("time")}
            />
          ) : (
            <>
              <Section title={t("day")} anchor={ANCHOR.time}>
                <DayPicker today={today} weekStart={weekStart} value={date} onChange={pickDay} onWeek={setWeekStart} />
              </Section>
              <Section title={tTimes("time")}>
                {availability.isError ? (
                  <ScreenProblem
                    messages="club.booking"
                    error={availability.error}
                    onRetry={() => void availability.refetch()}
                  />
                ) : !availability.data ? (
                  <TimesSkeleton />
                ) : availability.data.starts.length === 0 ? (
                  <NoTimes date={date} onDay={pickDay} />
                ) : (
                  <TimeGrid
                    label={tTimes("time")}
                    availability={availability.data}
                    value={start}
                    onChange={(at) => {
                      setStart(at);
                      finish("services", "time");
                    }}
                  />
                )}
                <PickedStart chosen={chosen} gone={gone} />
              </Section>
            </>
          )}
          {insideCutoff && (
            <Alert status="warning">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Title>{t("insideCutoff", { hours: availability.data!.cutoffHours })}</Alert.Title>
              </Alert.Content>
            </Alert>
          )}
          {availability.data && (
            <Section title={t("total")}>
              <Totals availability={availability.data} />
              {availability.data.depositSen > 0 && <DepositNote />}
              <HeldVouchers />
            </Section>
          )}
        </>
      )}

      {options?.terms && !needsTerms && <p className="text-sm text-muted">{t("termsAccepted")}</p>}

      {book.isError && (
        <StartProblem
          error={book.error}
          messages="club.booking"
          onPick={(iso) => {
            book.reset();
            pickDay(mytDay(iso));
            setStart(iso);
          }}
        />
      )}

      {pickedBranch && <BranchContact branch={pickedBranch} />}

      <BottomBar
        label={t("finish")}
        next={next ?? (availability.data ? dueNow(availability.data) : null)}
        jumpTo={nextPart && ANCHOR[nextPart]}
        fix={
          unmet.length > 0 &&
          onlyFix && (
            <Button
              variant="secondary"
              size="sm"
              aria-label={t("addService", { service: localName(onlyFix.name, locale) })}
              onPress={() => pick([...codes, onlyFix.code])}
            >
              {t("add")}
            </Button>
          )
        }
      >
        {/* the Terms come once there's a time to agree to, so the bar stays small while choosing */}
        {needsTerms && chosen && (
          <div className="flex flex-col">
            <Checkbox isSelected={termsOk} onChange={setTermsOk}>
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <Label>{t("terms")}</Label>
              </Checkbox.Content>
            </Checkbox>
            <TermsLink />
          </div>
        )}
        <Button
          variant="primary"
          fullWidth
          size="lg"
          isDisabled={!canSubmit}
          isPending={busy}
          onPress={() => book.mutate()}
        >
          {deposit > 0 ? t("pay", { amount: formatRm(deposit, locale) }) : t("confirm")}
        </Button>
      </BottomBar>
    </div>
  );
}

type Part = "car" | "branch" | "services" | "time";
const ANCHOR: Record<Part, string> = {
  car: "pick-car",
  branch: "pick-branch",
  services: "pick-services",
  time: "pick-time",
};

// the server's answer while the Member has no Branch to fall back on
function noBranchYet(error: unknown) {
  return problemInfo(error).slug === "validation" && problemFields(error, ["branchId"]).length > 0;
}

// a section of the form, or once it's done, one line saying what was picked
function Step({
  title,
  anchor,
  done,
  focusChange = false,
  onChange,
  children,
}: {
  title: string;
  anchor?: string;
  done: ReactNode;
  // folded by the Member's own pick, so focus isn't lost
  focusChange?: boolean;
  onChange: () => void;
  children?: ReactNode;
}) {
  const t = useTranslations("club.booking");
  const id = useId();
  const change = useRef<HTMLButtonElement>(null);
  const folded = !!done;
  useEffect(() => {
    if (folded && focusChange) change.current?.focus();
  }, [folded, focusChange]);
  if (!done) {
    return (
      <Section title={title} {...(anchor ? { anchor } : {})}>
        {children}
      </Section>
    );
  }
  return (
    <section
      aria-labelledby={id}
      className="flex items-center justify-between gap-3 rounded-[var(--radius)] border border-border bg-surface px-4 py-2"
    >
      <div className="min-w-0 break-words">
        <h2 id={id} className="inline text-sm text-muted">
          {title}
        </h2>{" "}
        <span className="font-semibold">{done}</span>
      </div>
      <Button
        ref={change}
        variant="ghost"
        size="sm"
        className="shrink-0"
        aria-label={t("changePart", { part: title })}
        onPress={onChange}
      >
        {t("change")}
      </Button>
    </section>
  );
}

// what happens to the Deposit on a cancel, in the same words as the Booking Terms page
function DepositNote() {
  const terms = useBookingTerms();
  const words = useDepositWords();
  if (!terms.data) return null;
  return <p className="text-sm text-pretty">{words(terms.data).change}</p>;
}

// a reminder of what's held, not a discount: the total stays the server's
function HeldVouchers() {
  const t = useTranslations("club.booking");
  const locale = useLocale();
  const valueOf = useVoucherValue();
  const vouchers = useQuery({ queryKey: VOUCHERS_KEY, queryFn: () => dataOrThrow(api.GET("/api/club/vouchers")) });
  const held = (vouchers.data?.vouchers ?? []).filter(
    (v) => v.status === "active" && v.company.code === DETAILING_COMPANY,
  );
  if (held.length === 0) return null;
  const values = held.map((v) => valueOf(v.covers));
  return (
    <p className="text-sm font-semibold">
      {t("vouchersHeld", { count: held.length, values: new Intl.ListFormat(intlLocale(locale)).format(values) })}
    </p>
  );
}

function AddOnNeeds({
  rule,
  options,
  onAdd,
}: {
  rule: BookingOptions["addOnRules"]["requires"][number];
  options: BookingOptions;
  onAdd: (code: string) => void;
}) {
  const t = useTranslations("club.booking");
  const locale = useLocale();
  const serviceById = (id: string) => options.services.find((s) => s.id === id);
  const needed = rule.anyOf.flatMap((id) => serviceById(id) ?? []);
  const alternatives = new Intl.ListFormat(intlLocale(locale), { type: "disjunction" }).format(
    needed.map((s) => localName(s.name, locale)),
  );
  const addOn = serviceById(rule.serviceId);
  if (!addOn) return null;
  return (
    <Alert status="warning">
      <Alert.Indicator />
      <Alert.Content className="flex flex-col items-start gap-2">
        <Alert.Title>{t("needs", { service: localName(addOn.name, locale), options: alternatives })}</Alert.Title>
        <div className="flex flex-wrap gap-2">
          {needed.map((s) => (
            <Button key={s.id} variant="secondary" size="sm" onPress={() => onAdd(s.code)}>
              {t("addService", { service: localName(s.name, locale) })}
            </Button>
          ))}
        </div>
      </Alert.Content>
    </Alert>
  );
}

// Service codes from the public site that this Branch doesn't take online, named from the catalogue
function NotOffered({ codes, branch }: { codes: string[]; branch: ClubBranch }) {
  const t = useTranslations("club.booking");
  const locale = useLocale();
  const catalogue = usePublicCatalogue();
  const names = codes.map((code) => serviceName(catalogue.data?.services, code, locale) ?? code);
  return (
    <Alert status="warning">
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Title>
          {t("notOffered", {
            branch: localName(branch.name, locale),
            services: new Intl.ListFormat(intlLocale(locale)).format(names),
          })}
        </Alert.Title>
      </Alert.Content>
    </Alert>
  );
}
