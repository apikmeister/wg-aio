"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { Button, Description, Input, Label, Radio, RadioGroup, Skeleton, TextField } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { paths } from "@wg/contract/client";
import { useLocale, useTranslations } from "next-intl";
import { useDropOff } from "@/components/bookings/drop-off";
import { DayPicker, ServicePicker, Totals } from "@/components/club/booking/pickers";
import { choiceCard, Section } from "@/components/club/parts";
import { ProblemState } from "@/components/problem-state";
import { QuotationProblem } from "@/components/quotation-problem";
import { JustTaken, TimeGrid, TimesSkeleton, useStartChoice } from "@/components/start-times";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { branchName, mytDay, shiftDay } from "@/lib/board";
import type { AdminBranch } from "@/lib/board";
import type { StaffCustomer } from "@/lib/bookings";
import { vehicleName } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatDay, formatRm } from "@/lib/format";
import { toIdentifier } from "@/lib/phone";

type StaffBody = paths["/api/admin/bookings"]["post"]["requestBody"]["content"]["application/json"];
type Made = paths["/api/admin/bookings"]["post"]["responses"][201]["content"]["application/json"];
type CounterMethod = Extract<NonNullable<StaffBody["deposit"]>, { via: "counter" }>["method"];

const COUNTER_METHODS = ["duitnow_qr", "debit_card", "credit_card"] as const satisfies readonly CounterMethod[];
const STARTS_KEY = ["admin", "booking-availability"] as const;

type Props = { branch?: string | undefined; phone?: string | undefined };

export function StaffNewBooking({ branch, phone }: Props) {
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
    body = (
      <BookingForm
        branches={branches.data.branches}
        today={mytDay(clock.data.now)}
        initialBranch={branch}
        initialPhone={phone}
      />
    );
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

type FormProps = {
  branches: AdminBranch[];
  today: string;
  initialBranch: string | undefined;
  initialPhone: string | undefined;
};

function BookingForm({ branches, today, initialBranch, initialPhone }: FormProps) {
  const t = useTranslations("staffBooking");
  const tMethods = useTranslations("dashboard.methods");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [branchId, setBranchId] = useState(branches.find((b) => b.id === initialBranch)?.id ?? branches[0]!.id);
  const [typed, setTyped] = useState(initialPhone ?? "");
  const [phone, setPhone] = useState(initialPhone ? toIdentifier(initialPhone) : null);
  const [pickedVehicle, setPickedVehicle] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [date, setDate] = useState(today);
  const [weekStart, setWeekStart] = useState(today);
  const [via, setVia] = useState<"link" | "counter">("link");
  const [method, setMethod] = useState<CounterMethod | null>(null);
  const [made, setMade] = useState<Made | null>(null);

  const customer = useQuery({
    queryKey: ["admin", "booking-customer", branchId, phone],
    enabled: !!phone,
    queryFn: () =>
      dataOrThrow(api.GET("/api/admin/booking/customer", { params: { query: { branchId, phone: phone! } } })),
  });
  const vehicles = customer.data?.vehicles ?? [];
  const vehicleId = pickedVehicle ?? (vehicles.length === 1 ? vehicles[0]!.id : null);

  const optionsQuery = useQuery({
    queryKey: ["admin", "booking-options", branchId, vehicleId],
    enabled: !!customer.data && !!vehicleId,
    queryFn: () =>
      dataOrThrow(api.GET("/api/admin/booking/options", { params: { query: { branchId, vehicleId: vehicleId! } } })),
  });
  const options = optionsQuery.data;
  const picked = options ? options.services.filter((s) => codes.includes(s.code)) : [];
  const pickedIds = picked.map((s) => s.id);

  const availability = useQuery({
    queryKey: [...STARTS_KEY, branchId, vehicleId, pickedIds, date],
    enabled: pickedIds.length > 0,
    queryFn: () =>
      dataOrThrow(
        api.GET("/api/admin/booking/availability", {
          params: { query: { branchId, vehicleId: vehicleId!, serviceIds: pickedIds, date } },
        }),
      ),
  });
  const { start, setStart, chosen, onRefused } = useStartChoice(availability.data?.starts, STARTS_KEY);
  const depositSen = availability.data?.depositSen ?? 0;

  const book = useMutation({
    mutationFn: () => {
      const deposit: StaffBody["deposit"] = via === "link" ? { via } : { via, method: method! };
      return dataOrThrow(
        api.POST("/api/admin/bookings", {
          body: {
            branchId,
            vehicleId: vehicleId!,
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

  const goTo = (day: string) => {
    setDate(day);
    setStart(null);
    if (day < weekStart || day > shiftDay(weekStart, 6)) setWeekStart(day);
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
          setPhone(null);
          setTyped("");
        }}
      />
    );
  }

  const ready = !!chosen && (depositSen === 0 || via === "link" || !!method) && !book.isPending;
  const problem = book.isError ? problemInfo(book.error) : null;

  return (
    <>
      <Section title={t("branch")}>
        <RadioGroup
          aria-label={t("branch")}
          value={branchId}
          onChange={(id) => {
            setBranchId(id);
            setPickedVehicle(null);
            resetWork();
          }}
          className="flex flex-wrap gap-2"
        >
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
      </Section>

      <Section title={t("customer")}>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (!typed.trim()) return;
            setPhone(toIdentifier(typed));
            setPickedVehicle(null);
            resetWork();
          }}
        >
          <TextField value={typed} onChange={setTyped} className="min-w-0 flex-1 basis-56">
            <Label>{t("phone")}</Label>
            <Input variant="secondary" inputMode="tel" autoComplete="off" placeholder={t("phonePlaceholder")} />
          </TextField>
          <Button type="submit" variant="secondary" isPending={customer.isFetching}>
            {t("find")}
          </Button>
        </form>
        {phone && <CustomerFound query={customer} />}
      </Section>

      {customer.data && (
        <Section title={t("vehicle")}>
          {vehicles.length === 0 ? (
            <p className="text-sm text-muted">{t("noVehicles")}</p>
          ) : (
            <VehicleRadios
              vehicles={vehicles}
              value={vehicleId}
              onChange={(id) => {
                setPickedVehicle(id);
                resetWork();
              }}
            />
          )}
        </Section>
      )}

      {customer.data && vehicleId && (
        <Section title={t("services")}>
          {optionsQuery.isError ? (
            <QuotationProblem
              words="staffBooking.problems"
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
            <ServicePicker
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

      {pickedIds.length > 0 && (
        <>
          <Section title={t("day")}>
            <DayPicker today={today} weekStart={weekStart} value={date} onChange={goTo} onWeek={setWeekStart} />
          </Section>
          <Section title={t("time")}>
            {availability.isError ? (
              <QuotationProblem
                words="staffBooking.problems"
                error={availability.error}
                onRetry={() => void availability.refetch()}
              />
            ) : !availability.data ? (
              <TimesSkeleton label={t("loadingTimes")} />
            ) : availability.data.starts.length === 0 ? (
              <div className="flex flex-col items-start gap-2 rounded-[var(--radius)] border border-dashed border-border p-4">
                <p className="font-semibold">{t("noTimes", { day: formatDay(date, locale) })}</p>
                <Button variant="secondary" size="sm" onPress={() => goTo(shiftDay(date, 1))}>
                  {t("tryDay", { day: formatDay(shiftDay(date, 1), locale) })}
                </Button>
              </div>
            ) : (
              <TimeGrid label={t("time")} availability={availability.data} value={start} onChange={setStart} />
            )}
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
                <RadioGroup
                  value={method}
                  onChange={(m) => setMethod(m as CounterMethod)}
                  className="flex flex-col gap-2 ps-7"
                >
                  <Label>{t("method")}</Label>
                  <div className="flex flex-wrap gap-x-5 gap-y-2">
                    {COUNTER_METHODS.map((m) => (
                      <Radio key={m} value={m}>
                        <Radio.Content>
                          <Radio.Control>
                            <Radio.Indicator />
                          </Radio.Control>
                          <Label>{tMethods(m)}</Label>
                        </Radio.Content>
                      </Radio>
                    ))}
                  </div>
                </RadioGroup>
              )}
            </Section>
          )}
        </>
      )}

      {customer.data && <Description>{t("termsNote")}</Description>}

      {problem?.slug === "just-taken" ? (
        <JustTaken
          title={t("justTaken")}
          nextLabel={t("nextFree")}
          starts={problem.nextStarts ?? []}
          onPick={(iso) => {
            book.reset();
            goTo(mytDay(iso));
            setStart(iso);
          }}
        />
      ) : (
        book.isError && <QuotationProblem words="staffBooking.problems" error={book.error} />
      )}

      {customer.data && (
        <Button
          variant="primary"
          className="self-start"
          isDisabled={!ready}
          isPending={book.isPending}
          onPress={() => book.mutate()}
        >
          {t("book")}
        </Button>
      )}
    </>
  );
}

function CustomerFound({ query }: { query: { data?: StaffCustomer | undefined; error: unknown; isError: boolean } }) {
  const t = useTranslations("staffBooking");
  if (query.isError) {
    return problemInfo(query.error).slug === "not-found" ? (
      <p className="text-sm font-semibold">{t("notFound")}</p>
    ) : (
      <QuotationProblem words="staffBooking.problems" error={query.error} />
    );
  }
  if (!query.data) {
    return (
      <div role="status" aria-label={t("finding")}>
        <Skeleton className="h-6 w-56 rounded-md" />
      </div>
    );
  }
  const { name, phone } = query.data.customer;
  return (
    <p className="break-words">
      <span className="font-semibold">{name}</span>
      <span className="text-sm text-muted"> · {phone}</span>
    </p>
  );
}

function VehicleRadios({
  vehicles,
  value,
  onChange,
}: {
  vehicles: StaffCustomer["vehicles"];
  value: string | null;
  onChange: (id: string) => void;
}) {
  const t = useTranslations("staffBooking");
  const tSizes = useTranslations("club.sizes");
  return (
    <RadioGroup aria-label={t("vehicle")} value={value} onChange={onChange} className="flex flex-col gap-2">
      {vehicles.map((v) => (
        <Radio key={v.id} value={v.id} className={choiceCard}>
          <Radio.Content>
            <Radio.Control>
              <Radio.Indicator />
            </Radio.Control>
            <Label className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span className="font-semibold break-words">{vehicleName(v) || t("noPlate")}</span>
              {v.plate && vehicleName(v) !== v.plate && (
                <span className="wg-display text-sm text-muted">{v.plate}</span>
              )}
              <span className="text-sm text-muted">{tSizes(v.sizeClass)}</span>
            </Label>
          </Radio.Content>
        </Radio>
      ))}
    </RadioGroup>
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
    <div
      role="status"
      aria-label={t("booked")}
      className="flex min-w-0 flex-col items-start gap-3 rounded-[var(--radius)] border border-success/40 bg-success-soft p-4 text-success-soft-foreground sm:p-5"
    >
      <h2 className="wg-display text-lg font-bold">{t("booked")}</h2>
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
    </div>
  );
}
