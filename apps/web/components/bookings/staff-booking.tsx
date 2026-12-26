"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { Button, Description, FieldError, Input, Label, Radio, RadioGroup, Skeleton, TextField } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { paths } from "@wg/contract/client";
import { useLocale, useTranslations } from "next-intl";
import { useCustomerLookup } from "@/components/bookings/customer-lookup";
import { CounterMethods } from "@/components/bookings/deposit-due";
import { useDropOff } from "@/components/bookings/drop-off";
import { DayPicker, GroupedServicePicker, Totals, VehiclePicker } from "@/components/club/booking/pickers";
import { choiceCard, Section } from "@/components/club/parts";
import { LanguageRadios, SizeRadios } from "@/components/customer-fields";
import type { SizeClass } from "@/components/customer-fields";
import { ProblemState, ScreenProblem } from "@/components/problem-state";
import {
  NoTimes,
  PickedStart,
  StartProblem,
  TimeGrid,
  TimesSkeleton,
  useDayNav,
  useStartChoice,
} from "@/components/start-times";
import { EmptyState, PageSkeleton } from "@/components/states";
import { StillNeeded } from "@/components/still-needed";
import { SuccessBox } from "@/components/success-box";
import { NamePhone } from "@/components/vehicle-line";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { branchName, mytDay } from "@/lib/board";
import type { AdminBranch } from "@/lib/board";
import type { CounterMethod } from "@/lib/bookings";
import { formatMyt } from "@/lib/demo-time";
import { formatRm } from "@/lib/format";
import { dropHandedPhone, handedPhone } from "@/lib/hand-over";
import { toPhone } from "@/lib/phone";
import type { Locale } from "@/lib/prefs";

type StaffBody = paths["/api/admin/bookings"]["post"]["requestBody"]["content"]["application/json"];
type Made = paths["/api/admin/bookings"]["post"]["responses"][201]["content"]["application/json"];

// a Customer the phone didn't find, added with the Booking
type NewCustomer = {
  name: string;
  language: Locale;
  plate: string;
  make: string;
  model: string;
  sizeClass: SizeClass | null;
};
const NO_ONE: NewCustomer = { name: "", language: "en", plate: "", make: "", model: "", sizeClass: null };

const STARTS_KEY = ["admin", "booking-availability"] as const;

export function StaffNewBooking({ branch }: { branch?: string | undefined }) {
  const t = useTranslations("staffBooking");
  const branches = useQuery({
    queryKey: ["admin", "branches"],
    queryFn: () => dataOrThrow(api.GET("/api/admin/branches")),
  });
  const clock = useQuery({ queryKey: ["clock"], queryFn: () => dataOrThrow(api.GET("/api/public/clock")) });

  const failed = [branches, clock].find((q) => q.isError);
  let body;
  if (failed) {
    body =
      problemInfo(failed.error).slug === "forbidden" ? (
        <EmptyState title={t("refused")} />
      ) : (
        <ProblemState error={failed.error} onRetry={() => void failed.refetch()} />
      );
  } else if (!branches.data || !clock.data) {
    body = <PageSkeleton label={t("loading")} rows={4} />;
  } else if (branches.data.branches.length === 0) {
    body = <EmptyState title={t("noBranch")} />;
  } else {
    body = <BookingForm branches={branches.data.branches} today={mytDay(clock.data.now)} initialBranch={branch} />;
  }

  return (
    <div className="flex w-full max-w-3xl min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="max-w-prose text-sm text-muted">{t("lead")}</p>
      </div>
      {body}
    </div>
  );
}

type FormProps = { branches: AdminBranch[]; today: string; initialBranch: string | undefined };

function BookingForm({ branches, today, initialBranch }: FormProps) {
  const t = useTranslations("staffBooking");
  const tTimes = useTranslations("times");
  const queryClient = useQueryClient();
  const [branchId, setBranchId] = useState(branches.find((b) => b.id === initialBranch)?.id ?? branches[0]!.id);
  // the phone the Walk-in screen handed over, if it did
  const [handed] = useState(handedPhone);
  const [typed, setTyped] = useState(handed ?? "");
  const [badPhone, setBadPhone] = useState(false);
  const [pickedVehicle, setPickedVehicle] = useState<string | null>(null);
  const [fresh, setFresh] = useState<NewCustomer>(NO_ONE);
  const [codes, setCodes] = useState<string[]>([]);
  const { date, weekStart, setWeekStart, goTo } = useDayNav(today);
  const [via, setVia] = useState<"link" | "counter">("link");
  const [method, setMethod] = useState<CounterMethod | null>(null);
  const [made, setMade] = useState<Made | null>(null);

  const lookup = useCustomerLookup(branchId);
  const { mutate: find } = lookup;
  const asked = useRef(false);
  useEffect(() => {
    dropHandedPhone();
    if (handed && !asked.current) {
      asked.current = true;
      find(handed);
    }
  }, [handed, find]);

  const found = lookup.data;
  const isNew = lookup.isError && problemInfo(lookup.error).slug === "not-found";
  const vehicles = found?.vehicles ?? [];
  const vehicleId = found ? (pickedVehicle ?? (vehicles.length === 1 ? vehicles[0]!.id : null)) : null;
  const sizeClass = isNew ? fresh.sizeClass : null;
  const bookingFor = vehicleId ? { vehicleId } : sizeClass ? { sizeClass } : null;

  const optionsQuery = useQuery({
    queryKey: ["admin", "booking-options", branchId, bookingFor],
    enabled: !!bookingFor,
    queryFn: () =>
      dataOrThrow(api.GET("/api/admin/booking/options", { params: { query: { branchId, ...bookingFor } } })),
  });
  const options = optionsQuery.data;
  const picked = options ? options.services.filter((s) => codes.includes(s.code)) : [];
  const pickedIds = picked.map((s) => s.id);

  const availability = useQuery({
    queryKey: [...STARTS_KEY, branchId, bookingFor, pickedIds, date],
    enabled: !!bookingFor && pickedIds.length > 0,
    queryFn: () =>
      dataOrThrow(
        api.GET("/api/admin/booking/availability", {
          params: { query: { branchId, ...bookingFor, serviceIds: pickedIds, date } },
        }),
      ),
  });
  const { start, setStart, chosen, gone, onRefused } = useStartChoice(availability.data?.starts, STARTS_KEY);
  const depositSen = availability.data?.depositSen ?? 0;

  const book = useMutation({
    mutationFn: () => {
      const deposit: StaffBody["deposit"] = via === "link" ? { via } : { via, method: method! };
      const who: Pick<StaffBody, "vehicleId" | "newCustomer"> = vehicleId
        ? { vehicleId }
        : {
            newCustomer: {
              phone: lookup.variables!,
              name: fresh.name.trim(),
              messageLanguage: fresh.language,
              vehicle: {
                plate: fresh.plate.trim(),
                make: fresh.make.trim(),
                model: fresh.model.trim(),
                sizeClass: fresh.sizeClass!,
              },
            },
          };
      return dataOrThrow(
        api.POST("/api/admin/bookings", {
          body: {
            branchId,
            ...who,
            serviceIds: pickedIds,
            start: chosen!.start,
            ...(depositSen > 0 ? { deposit } : {}),
          },
        }),
      );
    },
    onSuccess: (booked) => {
      setMade(booked);
      void queryClient.invalidateQueries({ queryKey: ["board"] });
    },
    onError: onRefused,
  });

  const pickDay = (day: string) => {
    goTo(day);
    setStart(null);
  };
  const resetWork = () => {
    setCodes([]);
    setStart(null);
    book.reset();
  };

  if (made) {
    return (
      <Booked
        made={made}
        onAnother={() => {
          setMade(null);
          resetWork();
          setPickedVehicle(null);
          setFresh(NO_ONE);
          lookup.reset();
          setTyped("");
        }}
      />
    );
  }

  const missing = (
    [
      ["vehicle", !isNew && !vehicleId],
      ["name", isNew && !fresh.name.trim()],
      ["plate", isNew && !fresh.plate.trim()],
      ["make", isNew && !fresh.make.trim()],
      ["model", isNew && !fresh.model.trim()],
      ["size", isNew && !fresh.sizeClass],
      ["service", pickedIds.length === 0],
      ["time", !chosen],
      ["method", depositSen > 0 && via === "counter" && !method],
    ] as const
  ).flatMap(([need, short]) => (short ? [t(`needs.${need}`)] : []));
  const someone = !!found || isNew;

  return (
    <>
      <Section title={t("branch")}>
        <BranchRadios
          branches={branches}
          value={branchId}
          onChange={(id) => {
            setBranchId(id);
            setPickedVehicle(null);
            resetWork();
          }}
        />
      </Section>

      <Section title={t("customer")}>
        <form
          className="flex flex-wrap items-start gap-2"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (!typed.trim()) return;
            const phone = toPhone(typed);
            setBadPhone(!phone);
            if (phone) find(phone);
            else lookup.reset();
            setPickedVehicle(null);
            setFresh(NO_ONE);
            resetWork();
          }}
        >
          <TextField
            value={typed}
            onChange={(next) => {
              setTyped(next);
              setBadPhone(false);
            }}
            isInvalid={badPhone}
            className="min-w-0 flex-1 basis-56"
          >
            <Label>{t("phone")}</Label>
            <Input inputMode="tel" autoComplete="off" placeholder={t("phonePlaceholder")} />
            <FieldError>{t("badPhone")}</FieldError>
          </TextField>
          <Button type="submit" variant="secondary" className="mt-6" isPending={lookup.isPending}>
            {t("find")}
          </Button>
        </form>
        {lookup.isPending ? (
          <div role="status" aria-label={t("finding")}>
            <Skeleton className="h-6 w-56 rounded-md" />
          </div>
        ) : found ? (
          <NamePhone name={found.customer.name} phone={found.customer.phone} />
        ) : isNew ? (
          <p className="text-sm font-semibold">{t("notFound")}</p>
        ) : (
          <ScreenProblem messages="staffBooking" error={lookup.error} />
        )}
      </Section>

      {found && (
        <Section title={t("vehicle")}>
          {vehicles.length === 0 ? (
            <p className="text-sm text-muted">{t("noVehicles")}</p>
          ) : (
            <VehiclePicker
              label={t("vehicle")}
              vehicles={vehicles}
              value={vehicleId}
              showSize
              onChange={(id) => {
                setPickedVehicle(id);
                resetWork();
              }}
            />
          )}
        </Section>
      )}

      {isNew && (
        <Section title={t("newCustomer")}>
          <NewCustomerFields
            value={fresh}
            onChange={(next) => {
              setFresh({ ...fresh, ...next });
              // a different Size Class prices the Services again
              if (next.sizeClass && next.sizeClass !== fresh.sizeClass) resetWork();
            }}
          />
        </Section>
      )}

      {bookingFor && (
        <Section title={t("services")}>
          {optionsQuery.isError ? (
            <ScreenProblem
              messages="staffBooking"
              error={optionsQuery.error}
              onRetry={() => void optionsQuery.refetch()}
            />
          ) : !options ? (
            <div role="status" aria-label={t("loadingServices")}>
              <Skeleton className="h-40 w-full rounded-[var(--radius)]" />
            </div>
          ) : options.services.length === 0 ? (
            <p className="text-sm text-muted">{t("noServices")}</p>
          ) : (
            <GroupedServicePicker
              services={options.services}
              value={codes}
              onChange={(next) => {
                setCodes(next);
                setStart(null);
                book.reset();
              }}
            />
          )}
          {options && options.services.length > 0 && pickedIds.length === 0 && (
            <p className="text-sm text-muted">{t("pickService")}</p>
          )}
        </Section>
      )}

      {bookingFor && pickedIds.length > 0 && (
        <>
          <Section title={t("day")}>
            <DayPicker today={today} weekStart={weekStart} value={date} onChange={pickDay} onWeek={setWeekStart} />
          </Section>
          <Section title={tTimes("time")}>
            {availability.isError ? (
              <ScreenProblem
                messages="staffBooking"
                error={availability.error}
                onRetry={() => void availability.refetch()}
              />
            ) : !availability.data ? (
              <TimesSkeleton />
            ) : availability.data.starts.length === 0 ? (
              <NoTimes date={date} onDay={pickDay} />
            ) : (
              <TimeGrid label={tTimes("time")} availability={availability.data} value={start} onChange={setStart} />
            )}
            <PickedStart chosen={chosen} gone={gone} />
          </Section>
          {availability.data && (
            <Section title={t("total")}>
              <Totals
                availability={availability.data}
                holdNote={t("holdNote", { minutes: availability.data.holdMinutes })}
              />
            </Section>
          )}
          {depositSen > 0 && (
            <Section title={t("deposit")}>
              <RadioGroup
                aria-label={t("deposit")}
                value={via}
                onChange={(v) => setVia(v as "link" | "counter")}
                className="flex flex-col gap-2"
              >
                {(["link", "counter"] as const).map((v) => (
                  <Radio key={v} value={v}>
                    <Radio.Content>
                      <Radio.Control>
                        <Radio.Indicator />
                      </Radio.Control>
                      <Label>{t(v === "link" ? "depositLink" : "depositCounter")}</Label>
                    </Radio.Content>
                  </Radio>
                ))}
              </RadioGroup>
              {via === "counter" && (
                <div className="ps-7">
                  <CounterMethods value={method} onChange={setMethod} />
                </div>
              )}
            </Section>
          )}
        </>
      )}

      {someone && <Description>{t("termsNote")}</Description>}

      {book.isError && (
        <StartProblem
          error={book.error}
          messages="staffBooking"
          onPick={(iso) => {
            book.reset();
            pickDay(mytDay(iso));
            setStart(iso);
          }}
        />
      )}

      {someone && <StillNeeded list={missing} />}
      {someone && (
        <Button
          variant="primary"
          className="self-start"
          isDisabled={missing.length > 0 || book.isPending}
          isPending={book.isPending}
          onPress={() => book.mutate()}
        >
          {t("book")}
        </Button>
      )}
    </>
  );
}

function BranchRadios({
  branches,
  value,
  onChange,
}: {
  branches: AdminBranch[];
  value: string;
  onChange: (id: string) => void;
}) {
  const t = useTranslations("staffBooking");
  const locale = useLocale();
  // nothing to choose at a single Branch, so just say which
  if (branches.length === 1) return <p className="font-semibold">{branchName(branches[0]!, locale)}</p>;
  return (
    <RadioGroup aria-label={t("branch")} value={value} onChange={onChange} className="flex flex-wrap gap-2">
      {branches.map((b) => (
        <Radio key={b.id} value={b.id} className={`${choiceCard} w-auto`}>
          <Radio.Content>
            <Radio.Control>
              <Radio.Indicator />
            </Radio.Control>
            <Label>{branchName(b, locale)}</Label>
          </Radio.Content>
        </Radio>
      ))}
    </RadioGroup>
  );
}

function NewCustomerFields({
  value,
  onChange,
}: {
  value: NewCustomer;
  onChange: (next: Partial<NewCustomer>) => void;
}) {
  const t = useTranslations("staffBooking");
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <TextField value={value.name} onChange={(name) => onChange({ name })} maxLength={100}>
        <Label>{t("name")}</Label>
        <Input autoComplete="off" />
      </TextField>
      <LanguageRadios
        label={t("language")}
        hint={t("languageHint")}
        value={value.language}
        onChange={(language) => onChange({ language })}
      />
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField value={value.plate} onChange={(plate) => onChange({ plate })} maxLength={16}>
          <Label>{t("plate")}</Label>
          <Input autoComplete="off" className="uppercase" />
        </TextField>
        <TextField value={value.make} onChange={(make) => onChange({ make })} maxLength={40}>
          <Label>{t("make")}</Label>
          <Input autoComplete="off" />
        </TextField>
        <TextField value={value.model} onChange={(model) => onChange({ model })} maxLength={60}>
          <Label>{t("model")}</Label>
          <Input autoComplete="off" />
        </TextField>
      </div>
      <SizeRadios label={t("sizeClass")} value={value.sizeClass} onChange={(sizeClass) => onChange({ sizeClass })} />
      <p className="text-sm text-muted">{t("newCustomerNote")}</p>
    </div>
  );
}

function Booked({ made, onAnother }: { made: Made; onAnother: () => void }) {
  const t = useTranslations("staffBooking");
  const locale = useLocale();
  const dropOff = useDropOff();
  const amount = formatRm(made.depositSen, locale);
  const deposit =
    made.depositSen === 0
      ? t("noDepositDue")
      : made.checkoutId && made.holdExpiresAt
        ? t("linkSent", { amount, time: formatMyt(made.holdExpiresAt, locale, "time") })
        : t("paidAtCounter", { amount });
  return (
    <SuccessBox title={t("booked")}>
      <p>{t("bookedBody", { code: made.code, bay: made.bay.code })}</p>
      <p className="font-semibold">{dropOff(made.start, made.readyAt, "dateTime")}</p>
      <p className="text-sm">{deposit}</p>
      <div className="flex flex-wrap gap-2">
        <Link href={`/bookings/${made.id}`} className={buttonVariants({ variant: "primary", size: "sm" })}>
          {t("open")}
        </Link>
        <Button variant="secondary" size="sm" onPress={onAnother}>
          {t("another")}
        </Button>
      </div>
    </SuccessBox>
  );
}
