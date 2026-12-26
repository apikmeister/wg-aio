"use client";

import { useState } from "react";
import { Disclosure, Table, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ToggleButton as AriaToggleButton } from "react-aria-components";
import { api, dataOrThrow } from "@/lib/api/browser";
import { mytDay } from "@/lib/board";
import {
  formatDayRange,
  formatMonth,
  formatMonthOnly,
  formatPercent,
  formatRm,
  formatRmOrDash,
  formatRmShort,
} from "@/lib/format";
import { isLocale } from "@/lib/prefs";
import { Block, MutedText, NUM_CELL, wayOf } from "./parts";
import type { Branch, Dashboard, ViewProps } from "./types";

type Month = Dashboard["revenue"]["months"][number];

// series colour follows the Branch's place in the full list, never the filtered one
const seriesOf = (all: Branch[], id: string) => String(all.findIndex((b) => b.id === id) + 1);

const branchIn = (m: Month, branchId: string) => m.branches.find((b) => b.branchId === branchId);
const senOf = (m: Month, branchId: string) => branchIn(m, branchId)?.sen ?? 0;

// axis steps of 1, 2 or 5 times a power of ten, three to five of them
function axisOf(tallest: number) {
  const rough = Math.max(1, tallest) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((k) => k * power).find((s) => s >= rough)!;
  const max = step * Math.max(1, Math.ceil(tallest / step));
  return { max, ticks: Array.from({ length: Math.round(max / step) }, (_, i) => (i + 1) * step) };
}

export function Revenue({ view }: ViewProps) {
  const t = useTranslations("dashboard.revenue");
  const tWhole = useTranslations("dashboard");
  const locale = useLocale();
  const { data, branches: shown } = view;
  const { months, totals, soFar } = data.revenue;
  const cars = data.showroom.totals;
  const [chartOrTable, setChartOrTable] = useState<"chart" | "table">("chart");
  const [picked, setPicked] = useState<string | null>(null);
  const pickedMonth = months.find((m) => m.month === picked) ?? months.at(-1);
  const hasAny = months.some((m) => m.branches.length > 0);
  const running = mytDay(data.asOf).slice(0, 7);
  // the picker shows every Branch or just one, so each figure is one the server sent
  const one = view.isAllBranches ? undefined : shown[0];
  const monthSen = (m: Month) => (one ? senOf(m, one.id) : m.sen);
  const periodSen = one ? (totals.branches.find((b) => b.branchId === one.id)?.sen ?? 0) : totals.sen;
  const soFarPercent = (one ? soFar?.branches.find((b) => b.branchId === one.id) : soFar)?.percent ?? null;
  const monthName = (m: Month) =>
    m.month === running ? t("soFar", { month: formatMonth(m.month, locale) }) : formatMonth(m.month, locale);
  const range =
    months.length > 0 ? `${formatMonth(months[0]!.month, locale)} – ${formatMonth(months.at(-1)!.month, locale)}` : "";

  return (
    <Block title={t("title")} note={range}>
      {!hasAny ? (
        <MutedText>{t("empty")}</MutedText>
      ) : (
        <div className="flex min-w-0 flex-col gap-5 rounded-[var(--radius)] bg-surface p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <dl className="flex flex-wrap gap-x-8 gap-y-3">
              <div className="flex flex-col">
                <dt className="text-xs text-muted">
                  {t("periodTotal", { branch: one?.name ?? tWhole("allBranches"), count: months.length })}
                </dt>
                <dd className="wg-display text-xl font-semibold whitespace-nowrap tabular-nums sm:text-2xl">
                  {formatRm(periodSen, locale)}
                </dd>
              </div>
              {!one && (
                <div className="flex flex-col">
                  <dt className="text-xs text-muted">{t("carSales", { count: months.length })}</dt>
                  <dd className="wg-display text-xl font-semibold whitespace-nowrap tabular-nums sm:text-2xl">
                    {formatRmOrDash(cars.sen, locale)}
                  </dd>
                  <dd className="text-xs text-muted">{t("carSalesNote", { count: cars.sales })}</dd>
                </div>
              )}
            </dl>
            <ToggleButtonGroup
              aria-label={t("view")}
              size="sm"
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={[chartOrTable]}
              onSelectionChange={(keys) => {
                const [next] = keys;
                if (next === "chart" || next === "table") setChartOrTable(next);
              }}
            >
              <ToggleButton id="chart">{t("chart")}</ToggleButton>
              <ToggleButton id="table">{t("table")}</ToggleButton>
            </ToggleButtonGroup>
          </div>

          {chartOrTable === "chart" ? (
            <>
              {shown.length > 1 && <Legend all={data.branches} shown={shown} />}
              <Bars
                months={months}
                all={data.branches}
                shown={shown}
                running={running}
                picked={pickedMonth?.month}
                onPick={setPicked}
                label={t("byMonth")}
              />
              {pickedMonth && (
                <div
                  aria-live="polite"
                  className="flex flex-col gap-2 rounded-[var(--radius)] bg-surface-secondary p-3"
                >
                  <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="text-sm font-semibold">{monthName(pickedMonth)}</span>
                    <span className="wg-display text-lg font-semibold whitespace-nowrap tabular-nums">
                      {formatRm(monthSen(pickedMonth), locale)}
                    </span>
                  </p>
                  {soFar && soFarPercent !== null && pickedMonth.month === running && (
                    <p className="text-sm text-muted">
                      {t("against", {
                        way: wayOf(soFarPercent),
                        percent: formatPercent(Math.abs(soFarPercent), locale),
                        days: formatDayRange(soFar.from, soFar.to, locale),
                        lastDays: formatDayRange(soFar.lastFrom, soFar.lastTo, locale),
                      })}
                    </p>
                  )}
                  {shown.length > 1 && (
                    <ul className="flex flex-col gap-1 text-sm">
                      {shown.map((b) => (
                        <li
                          key={b.id}
                          data-series={seriesOf(data.branches, b.id)}
                          className="flex justify-between gap-3"
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span aria-hidden className="wg-swatch size-2.5 shrink-0 rounded-sm" />
                            <span className="truncate">{b.name}</span>
                          </span>
                          <span className="tabular-nums">{formatRmOrDash(senOf(pickedMonth, b.id), locale)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="text-xs text-muted">{t("pickHint")}</p>
                </div>
              )}
            </>
          ) : (
            <Table variant="secondary">
              <Table.ScrollContainer>
                <Table.Content
                  aria-label={t("byMonth")}
                  className={`sm:min-w-[24rem] ${shown.length > 1 ? "wg-figures wg-lead" : ""}`}
                >
                  <Table.Header>
                    <Table.Column isRowHeader>{t("month")}</Table.Column>
                    {[
                      ...(one ? [] : [{ id: "all", name: tWhole("allBranches") }]),
                      ...shown.map((b) => ({ id: b.id, name: b.name })),
                    ].map((c) => (
                      <Table.Column key={c.id} className="text-end">
                        {c.name}
                      </Table.Column>
                    ))}
                  </Table.Header>
                  <Table.Body>
                    {months.map((m) => (
                      <Table.Row key={m.month} id={m.month}>
                        {[
                          <Table.Cell key="month" className="whitespace-nowrap">
                            {monthName(m)}
                          </Table.Cell>,
                          ...(one
                            ? []
                            : [
                                <Table.Cell key="all" data-label={tWhole("allBranches")} className={NUM_CELL}>
                                  {formatRmOrDash(m.sen, locale)}
                                </Table.Cell>,
                              ]),
                          ...shown.map((b) => (
                            <Table.Cell key={b.id} data-label={b.name} className={NUM_CELL}>
                              {formatRmOrDash(senOf(m, b.id), locale)}
                            </Table.Cell>
                          )),
                        ]}
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table.Content>
              </Table.ScrollContainer>
            </Table>
          )}

          {pickedMonth && <ByService month={pickedMonth} name={monthName(pickedMonth)} shown={shown} />}
        </div>
      )}
    </Block>
  );
}

function Legend({ all, shown }: { all: Branch[]; shown: Branch[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {shown.map((b) => (
        <li key={b.id} data-series={seriesOf(all, b.id)} className="flex items-center gap-1.5">
          <span aria-hidden className="wg-swatch size-2.5 rounded-sm" />
          <span>{b.name}</span>
        </li>
      ))}
    </ul>
  );
}

type BarsProps = {
  months: Month[];
  all: Branch[];
  shown: Branch[];
  running: string;
  picked: string | undefined;
  onPick: (month: string) => void;
  label: string;
};

function Bars({ months, all, shown, running, picked, onPick, label }: BarsProps) {
  const t = useTranslations("dashboard.revenue");
  const locale = useLocale();
  const segments = (m: Month) => shown.map((b) => ({ branch: b, sen: senOf(m, b.id) }));
  // scale only: how tall to draw, never a figure that's shown
  const axis = axisOf(Math.max(...months.map((m) => segments(m).reduce((s, x) => s + Math.max(0, x.sen), 0))));
  const height = (sen: number) => `${(Math.max(0, sen) / axis.max) * 100}%`;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <div aria-hidden className="relative h-48 w-11 shrink-0 text-xs text-muted tabular-nums">
          {axis.ticks.map((tick) => (
            <span
              key={tick}
              className="absolute right-0 translate-y-1/2 whitespace-nowrap"
              style={{ bottom: height(tick) }}
            >
              {formatRmShort(tick, locale)}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-48">
            {axis.ticks.map((tick) => (
              <span
                key={tick}
                className="absolute inset-x-0 border-t border-separator"
                style={{ bottom: height(tick) }}
              />
            ))}
          </div>
          <div
            role="group"
            aria-label={label}
            className="relative flex h-48 items-end gap-1 border-b border-separator sm:gap-2"
          >
            {months.map((m) => {
              const parts = segments(m);
              const name = formatMonth(m.month, locale);
              const detail = parts.map((p) => `${p.branch.name} ${formatRm(p.sen, locale)}`).join(", ");
              const isPicked = m.month === picked;
              const isRunning = m.month === running;
              return (
                <AriaToggleButton
                  key={m.month}
                  aria-label={`${isRunning ? t("soFar", { month: name }) : name}: ${detail}`}
                  isSelected={isPicked}
                  onChange={() => onPick(m.month)}
                  className={`flex h-full min-w-0 flex-1 cursor-pointer flex-col justify-end gap-[2px] rounded-t-[4px] outline-none data-[focus-visible]:ring-2 data-[focus-visible]:ring-focus ${isPicked ? "bg-default/70" : "hover:bg-default/40"}`}
                >
                  {parts.map((p) => (
                    <span
                      key={p.branch.id}
                      data-series={seriesOf(all, p.branch.id)}
                      className={`wg-bar block w-full first:rounded-t-[4px] ${isRunning ? "opacity-45" : ""}`}
                      style={{ height: height(p.sen) }}
                    />
                  ))}
                </AriaToggleButton>
              );
            })}
          </div>
          <div aria-hidden className="mt-2 flex gap-1 text-xs text-muted sm:gap-2">
            {months.map((m, i) => (
              <span
                key={m.month}
                className={`flex min-w-0 flex-1 flex-col items-center whitespace-nowrap ${i % 3 === 0 ? "" : "max-sm:invisible"}`}
              >
                <span>{formatMonthOnly(m.month, locale)}</span>
                {(i === 0 || i === months.length - 1) && <span>{m.month.slice(0, 4)}</span>}
              </span>
            ))}
          </div>
        </div>
      </div>
      {months.at(-1)?.month === running && (
        <p className="text-xs text-muted">{t("runningNote", { month: formatMonth(running, locale) })}</p>
      )}
    </div>
  );
}

// the picked month's Services, biggest first
function ByService({ month, name, shown }: { month: Month; name: string; shown: Branch[] }) {
  const t = useTranslations("dashboard.revenue");
  const locale = useLocale();
  const catalogue = useQuery({
    queryKey: ["public", "catalogue"],
    queryFn: () => dataOrThrow(api.GET("/api/public/catalogue")),
    staleTime: Infinity,
  });
  const serviceName = (code: string) => {
    const found = catalogue.data?.services.find((s) => s.code === code);
    if (!found) return code;
    return (isLocale(locale) ? found.name[locale] : undefined) ?? found.name.en;
  };
  const one = shown.length === 1 ? shown[0] : undefined;
  const rows = one ? (branchIn(month, one.id)?.services ?? []) : month.services;
  const splitOf = (code: string) =>
    shown.flatMap((b) => {
      const at = branchIn(month, b.id)?.services.find((s) => s.code === code);
      return at ? [`${b.name} ${formatRm(at.sen, locale)}`] : [];
    });

  return (
    <Disclosure className="min-w-0">
      <Disclosure.Heading>
        <Disclosure.Trigger className="flex items-center gap-2 text-sm font-semibold">
          {t("byServiceIn", { month: name })}
          <Disclosure.Indicator />
        </Disclosure.Trigger>
      </Disclosure.Heading>
      <Disclosure.Content>
        <Disclosure.Body className="pt-3">
          {rows.length === 0 ? (
            <MutedText>{t("noServices")}</MutedText>
          ) : (
            <ol
              aria-label={t("byServiceIn", { month: name })}
              className="flex flex-col divide-y divide-separator text-sm"
            >
              {rows.map((r) => (
                <li key={r.code} className="flex items-baseline justify-between gap-3 py-1.5">
                  <span className="flex min-w-0 flex-col">
                    <span>{serviceName(r.code)}</span>
                    {!one && (
                      <span className="text-xs text-pretty text-muted tabular-nums">{splitOf(r.code).join(" · ")}</span>
                    )}
                  </span>
                  <span className="shrink-0 tabular-nums">{formatRm(r.sen, locale)}</span>
                </li>
              ))}
            </ol>
          )}
        </Disclosure.Body>
      </Disclosure.Content>
    </Disclosure>
  );
}
