"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Alert, Button, Checkbox, Label, Skeleton } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { BranchPicker, DayPicker, ServicePicker, Totals, VehiclePicker } from "./pickers";
import { TimeGrid } from "@/components/start-times";
import { BottomBar, Section } from "@/components/club/parts";
import { ProblemAlert, ProblemState, isRetryable } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { mytDay, shiftDay } from "@/lib/board";
import { isOwned, localName, vehicleName } from "@/lib/club";
import type { BookingOptions, ClubBranch, GarageVehicle } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatDay, formatRm, intlLocale } from "@/lib/format";
import { readHandoff } from "@/lib/handoff";
import type { Handoff, SearchParams } from "@/lib/handoff";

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
  const tSizes = useTranslations("club.sizes");
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [vehicleId, setVehicleId] = useState(() => firstVehicle(vehicles, handoff));
  const [branchId, setBranchId] = useState(() => firstBranch(branches, handoff));
  const [codes, setCodes] = useState(handoff.services);
  const [date, setDate] = useState(today);
  const [weekStart, setWeekStart] = useState(today);
  const [start, setStart] = useState<string | null>(null);
  const [termsOk, setTermsOk] = useState(false);

  const optionsQuery = useQuery({
    queryKey: ["club", "booking-options", branchId, vehicleId],
    enabled: !!branchId && !!vehicleId,
    queryFn: () =>
      dataOrThrow(
        api.GET("/api/club/booking/options", { params: { query: { branchId: branchId!, vehicleId: vehicleId! } } }),
      ),
  });
  const options = optionsQuery.data;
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
  const chosen = availability.data?.starts.find((s) => start && Date.parse(s.start) === Date.parse(start));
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
      void queryClient.invalidateQueries({ queryKey: ["club", "home"] });
      if (booking.checkoutId) router.push(`/pay/${booking.checkoutId}`);
    },
    onError: (error) => {
      if (problemInfo(error).slug !== "just-taken") return;
      setStart(null);
      void queryClient.invalidateQueries({ queryKey: ["club", "availability"] });
    },
  });

  const goTo = (day: string) => {
    setDate(day);
    setStart(null);
    if (day < weekStart || day > shiftDay(weekStart, 6)) setWeekStart(day);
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

  if (book.data && !book.data.checkoutId) {
    const branch = branches.find((b) => b.id === book.data.branchId);
    return (
      <section className="flex flex-col items-start gap-3 rounded-[var(--radius)] border border-border bg-surface p-5">
        <h2 className="wg-display text-xl font-bold">{t("confirmedTitle")}</h2>
        <p>
          {t("confirmedBody", {
            start: formatMyt(book.data.start, locale),
            branch: branch ? localName(branch.name, locale) : "",
            ready: formatMyt(book.data.readyAt, locale, "time"),
          })}
        </p>
        <Link href="/" className={buttonVariants({ variant: "primary" })}>
          {t("goHome")}
        </Link>
      </section>
    );
  }

  const vehicle = vehicles.find((v) => v.id === vehicleId);
  const branch = branches.find((b) => b.id === branchId);
  const canSubmit = !!chosen && (!needsTerms || termsOk) && !book.isPending;
  const deposit = availability.data?.depositSen ?? 0;

  return (
    <>
      <Section title={t("vehicle")}>
        <VehiclePicker
          vehicles={vehicles}
          value={vehicleId}
          onChange={(id) => {
            setVehicleId(id);
            setStart(null);
          }}
        />
      </Section>

      <Section title={t("branch")}>
        <BranchPicker
          branches={branches}
          value={branchId}
          onChange={(id) => {
            setBranchId(id);
            setStart(null);
          }}
        />
      </Section>

      <Section title={t("services")}>
        {!vehicleId || !branchId ? (
          <p className="text-sm text-muted">{t("pickCarAndBranch")}</p>
        ) : optionsQuery.isError ? (
          <BookingProblem error={optionsQuery.error} onRetry={() => void optionsQuery.refetch()} />
        ) : !options ? (
          <Skeleton className="h-40 w-full rounded-[var(--radius)]" />
        ) : (
          <>
            {vehicle && isOwned(vehicle) && (
              <p className="text-sm text-muted">
                {t("sizeGuide", { car: vehicleName(vehicle), size: tSizes(options.sizeClass) })}
              </p>
            )}
            {notOffered.length > 0 && branch && <NotOffered codes={notOffered} branch={branch} />}
            <ServicePicker services={options.services} value={picked.map((s) => s.code)} onChange={pick} />
            {unmet.map((rule) => (
              <AddOnNeeds key={rule.serviceId} rule={rule} options={options} onAdd={(code) => pick([...codes, code])} />
            ))}
          </>
        )}
      </Section>

      {options && pickedIds.length === 0 && <p className="text-sm text-muted">{t("pickService")}</p>}

      {timesWanted && (
        <>
          <Section title={t("day")}>
            <DayPicker today={today} weekStart={weekStart} value={date} onChange={goTo} onWeek={setWeekStart} />
          </Section>
          <Section title={t("time")}>
            {availability.isError ? (
              <BookingProblem error={availability.error} onRetry={() => void availability.refetch()} />
            ) : !availability.data ? (
              <div role="status" aria-label={t("loadingTimes")} className="grid grid-cols-4 gap-2">
                {Array.from({ length: 8 }, (_, i) => (
                  <Skeleton key={i} className="h-9 rounded-[var(--radius)]" />
                ))}
              </div>
            ) : availability.data.starts.length === 0 ? (
              <div className="flex flex-col items-start gap-2 rounded-[var(--radius)] border border-dashed border-border p-4">
                <p className="font-semibold">{t("noTimes", { day: formatDay(date, locale) })}</p>
                <Button variant="secondary" size="sm" onPress={() => goTo(shiftDay(date, 1))}>
                  {t("tryDay", { day: formatDay(shiftDay(date, 1), locale) })}
                </Button>
              </div>
            ) : (
              <>
                <TimeGrid label={t("time")} availability={availability.data} value={start} onChange={setStart} />
                {chosen && (
                  <p className="text-sm font-semibold">
                    {t("dropOff", {
                      start: formatMyt(chosen.start, locale, "time"),
                      ready: formatMyt(chosen.readyAt, locale, "time"),
                    })}
                  </p>
                )}
              </>
            )}
          </Section>
          {availability.data && (
            <Section title={t("total")}>
              <Totals availability={availability.data} />
            </Section>
          )}
        </>
      )}

      {options?.terms &&
        (needsTerms ? (
          <Checkbox isSelected={termsOk} onChange={setTermsOk}>
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              <Label>{t("terms", { version: options.terms.version })}</Label>
            </Checkbox.Content>
          </Checkbox>
        ) : (
          <p className="text-sm text-muted">{t("termsAccepted")}</p>
        ))}

      {book.isError && (
        <SubmitProblem
          error={book.error}
          onPick={(iso) => {
            book.reset();
            goTo(mytDay(iso));
            setStart(iso);
          }}
        />
      )}

      <BottomBar>
        <Button
          variant="primary"
          fullWidth
          size="lg"
          isDisabled={!canSubmit}
          isPending={book.isPending}
          onPress={() => book.mutate()}
        >
          {deposit > 0 ? t("pay", { amount: formatRm(deposit, locale) }) : t("confirm")}
        </Button>
      </BottomBar>
    </>
  );
}

function useBookingProblemText() {
  const t = useTranslations("club.booking.problems");
  return (error: unknown) => {
    const { slug } = problemInfo(error);
    return t.has(slug as "not-found") ? t(slug as "not-found") : undefined;
  };
}

function BookingProblem({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const text = useBookingProblemText();
  const problem = problemInfo(error);
  return <ProblemAlert problem={problem} text={text(error)} onRetry={isRetryable(problem) ? onRetry : undefined} />;
}

function SubmitProblem({ error, onPick }: { error: unknown; onPick: (iso: string) => void }) {
  const t = useTranslations("club.booking");
  const locale = useLocale();
  const text = useBookingProblemText();
  const problem = problemInfo(error);
  if (problem.slug !== "just-taken") return <ProblemAlert problem={problem} text={text(error)} />;
  const raw = (error as { nextStarts?: unknown }).nextStarts;
  const next = Array.isArray(raw) ? raw.filter((s): s is string => typeof s === "string") : [];
  return (
    <Alert status="warning" role="alert">
      <Alert.Indicator />
      <Alert.Content className="flex flex-col items-start gap-2">
        <Alert.Title>{t("problems.just-taken")}</Alert.Title>
        {next.length > 0 && (
          <>
            <Alert.Description>{t("nextFree")}</Alert.Description>
            <div className="flex flex-wrap gap-2">
              {next.map((iso) => (
                <Button key={iso} variant="secondary" size="sm" onPress={() => onPick(iso)}>
                  {formatMyt(iso, locale)}
                </Button>
              ))}
            </div>
          </>
        )}
      </Alert.Content>
    </Alert>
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
  const catalogue = useQuery({
    queryKey: ["public", "catalogue"],
    queryFn: () => dataOrThrow(api.GET("/api/public/catalogue")),
  });
  const names = codes.map((code) => {
    const found = catalogue.data?.services.find((s) => s.code === code);
    return found ? localName(found.name, locale) : code;
  });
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
