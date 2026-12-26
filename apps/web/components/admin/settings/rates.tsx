"use client";

import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { QueryState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { SuccessBox } from "@/components/success-box";
import { api, dataOrThrow, problemFields } from "@/lib/api/browser";
import type { Json } from "@/lib/club";
import { formatCount, formatRm, numberOf, rmInput, senOf, toSen } from "@/lib/format";
import { AreaSave, AreaScreen, CellField, td, th, useNamed, HeldWhile } from "./area";
import { PasswordSave, useSaveWithPassword } from "./password";
import { changesOf } from "./unsaved";
import type { Change } from "./unsaved";

type Prices = Json<"/api/admin/settings/prices", "get">;
type Durations = Json<"/api/admin/settings/durations", "get">;
type Service = Prices["services"][number];
type SizeClass = Prices["rates"][number]["sizeClass"];

const SIZES: SizeClass[] = ["S", "M", "L", "XL"];
const PRICES_KEY = ["admin", "settings", "prices"] as const;
const DURATIONS_KEY = ["admin", "settings", "durations"] as const;

export function PricesSettings() {
  const query = useQuery({ queryKey: PRICES_KEY, queryFn: () => dataOrThrow(api.GET("/api/admin/settings/prices")) });
  return (
    <AreaScreen area="prices">
      {!query.data ? (
        <QueryState query={query} />
      ) : (
        <Rates services={query.data.services}>
          <PricesForm view={query.data} />
        </Rates>
      )}
    </AreaScreen>
  );
}

function PricesForm({ view }: { view: Prices }) {
  const t = useTranslations("settings");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [values, setValues] = useState(() => view.rates.map((r) => rmInput(r.priceSen)));
  const save = useSaveWithPassword({
    save: (sent: string[]) =>
      dataOrThrow(
        api.PUT("/api/admin/settings/prices", {
          body: { rates: view.rates.map((r, i) => ({ ...r, priceSen: senOf(sent[i] ?? "") })) },
        }),
      ),
    onSaved: (saved) => {
      setValues(saved.rates.map((r) => rmInput(r.priceSen)));
      queryClient.setQueryData(PRICES_KEY, { ...view, rates: saved.rates });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(values);
  };
  const saved = view.rates.map((r) => rmInput(r.priceSen));
  const changes = useRateChanges(
    view,
    saved,
    values,
    (v) => {
      const sen = toSen(v);
      return sen === null ? v : formatRm(sen, locale);
    },
    (v) => toSen(v) === null,
  );
  return (
    <form aria-label={t("areas.prices.title")} onSubmit={submit} noValidate className="flex flex-col gap-4">
      <HeldWhile saving={save.isPending}>
        <RateGrid
          area="prices"
          view={view}
          values={values}
          onChange={setValues}
          invalid={problemFields(
            save.error,
            view.rates.map((_, i) => `rates.${i}.priceSen`),
          )}
          changes={changes}
          step={0.01}
        />
      </HeldWhile>
      <div className="flex flex-col gap-4 border-t border-separator pt-4">
        <PasswordSave saving={save} messages="settings.prices" label={t("prices.save")} changes={changes}>
          {save.isSuccess && changes.length === 0 && (
            <SuccessBox title={t("saved")}>
              <p className="text-sm">{t("savedBody")}</p>
            </SuccessBox>
          )}
        </PasswordSave>
      </div>
    </form>
  );
}

export function DurationsSettings() {
  const query = useQuery({
    queryKey: DURATIONS_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/admin/settings/durations")),
  });
  return (
    <AreaScreen area="durations">
      {!query.data ? (
        <QueryState query={query} />
      ) : (
        <Rates services={query.data.services}>
          <DurationsForm view={query.data} />
        </Rates>
      )}
    </AreaScreen>
  );
}

function DurationsForm({ view }: { view: Durations }) {
  const t = useTranslations("settings");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [values, setValues] = useState(() => view.rates.map((r) => String(r.durationMin)));
  const save = useMutation({
    mutationFn: (sent: string[]) =>
      dataOrThrow(
        api.PUT("/api/admin/settings/durations", {
          body: { rates: view.rates.map((r, i) => ({ ...r, durationMin: numberOf(sent[i] ?? "") })) },
        }),
      ),
    onSuccess: (saved) => {
      setValues(saved.rates.map((r) => String(r.durationMin)));
      queryClient.setQueryData(DURATIONS_KEY, { ...view, rates: saved.rates });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(values);
  };
  const changes = useRateChanges(
    view,
    view.rates.map((r) => String(r.durationMin)),
    values,
    (v) => (/^\d+$/.test(v.trim()) ? t("rates.minutes", { n: formatCount(Number(v), locale) }) : v),
    (v) => !/^\s*0*[1-9]\d*\s*$/.test(v),
  );
  return (
    <form aria-label={t("areas.durations.title")} onSubmit={submit} noValidate className="flex flex-col gap-4">
      <HeldWhile saving={save.isPending}>
        <RateGrid
          area="durations"
          view={view}
          values={values}
          onChange={setValues}
          invalid={problemFields(
            save.error,
            view.rates.map((_, i) => `rates.${i}.durationMin`),
          )}
          changes={changes}
          step={1}
        />
      </HeldWhile>
      <AreaSave area="durations" saving={save} changes={changes} />
    </form>
  );
}

// one line per cell that differs from what's saved, named by its Service and Size Class
function useRateChanges(
  view: { services: Service[]; rates: { serviceId: string; sizeClass: SizeClass }[] },
  saved: string[],
  values: string[],
  show: (value: string) => string,
  isBad: (value: string) => boolean,
) {
  const named = useNamed();
  return changesOf(
    view.rates.map((r, i) => {
      const service = view.services.find((s) => s.id === r.serviceId);
      return {
        key: String(i),
        label: `${service ? named(service) : ""} · ${r.sizeClass}`,
        was: saved[i] ?? "",
        now: values[i] ?? "",
      };
    }),
    show,
    isBad,
  );
}

function Rates({ services, children }: { services: Service[]; children: ReactNode }) {
  const t = useTranslations("settings.rates");
  return (
    <>
      <p className="text-sm text-muted">
        {t.rich("byQuotation", {
          link: (chunks) => (
            <Link href="/quotations" className="font-semibold text-foreground underline underline-offset-4">
              {chunks}
            </Link>
          ),
        })}
      </p>
      {services.length === 0 ? <EmptyState title={t("empty")} /> : children}
    </>
  );
}

// Services down the side, Size Classes across; a Size Class a Service isn't priced at stays empty.
// On a phone the Size Classes head the list once and stay in view, so it can't scroll sideways there
function RateGrid({
  area,
  view,
  values,
  onChange,
  invalid,
  changes,
  step,
}: {
  area: "prices" | "durations";
  view: { services: Service[]; rates: { serviceId: string; sizeClass: SizeClass }[] };
  values: string[];
  onChange: (values: string[]) => void;
  invalid: string[];
  changes: Change[];
  step: number;
}) {
  const t = useTranslations("settings");
  const named = useNamed();
  const field = area === "prices" ? "priceSen" : "durationMin";
  const unit = t(`${area}.unit`);
  return (
    <div className="wg-scroll-shadow sm:-mx-1 sm:overflow-x-auto sm:px-1">
      <table aria-label={t(`${area}.table`)} className="wg-rates w-full border-collapse text-sm sm:min-w-[38rem]">
        <thead>
          <tr>
            <th scope="col" className={th}>
              {t("rates.service")}
            </th>
            {SIZES.map((size) => (
              <th key={size} scope="col" className={`${th} tabular-nums`}>
                <span className="whitespace-nowrap max-sm:hidden">{t("rates.sizeIn", { size, unit })}</span>
                <span className="sm:hidden">{t("rates.sizeShort", { size, unit })}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {view.services.map((service) => (
            <tr key={service.id}>
              <th scope="row" className={`${td} text-left font-medium`}>
                {named(service)}
              </th>
              {SIZES.map((size) => {
                const i = view.rates.findIndex((r) => r.serviceId === service.id && r.sizeClass === size);
                return (
                  <td key={size} className={td}>
                    {i < 0 ? (
                      <span className="text-muted">
                        <span aria-hidden className="sm:hidden">
                          —
                        </span>
                        <span className="max-sm:sr-only">{t("rates.notOffered")}</span>
                      </span>
                    ) : (
                      <CellField
                        label={t(`${area}.cell`, { service: named(service), size })}
                        value={values[i] ?? ""}
                        onChange={(text) => onChange(values.map((v, j) => (j === i ? text : v)))}
                        invalid={
                          invalid.includes(`rates.${i}.${field}`) || changes.some((c) => c.key === String(i) && c.bad)
                        }
                        changed={changes.some((c) => c.key === String(i))}
                        type="number"
                        step={step}
                        className="min-w-0 max-sm:[&_input]:px-2 sm:max-w-32 [&_input]:w-full"
                      />
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
