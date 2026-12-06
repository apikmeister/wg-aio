"use client";

import { useState } from "react";
import { Table, ToggleButton, ToggleButtonGroup, Tooltip } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ToggleButton as AriaToggleButton } from "react-aria-components";
import { api, dataOrThrow } from "@/lib/api/browser";
import { formatMonth, formatRm } from "@/lib/format";
import { isLocale } from "@/lib/prefs";
import { Block, Quiet } from "./parts";
import type { Dashboard } from "./types";

type Branch = Dashboard["branches"][number];
type Month = Dashboard["revenue"]["months"][number];

const num = "text-end tabular-nums whitespace-nowrap";

// series colour follows the Branch's place in the full list, never the filtered one
export const seriesOf = (all: Branch[], id: string) => String(all.findIndex((b) => b.id === id) + 1);

export function Revenue({ data, shown }: { data: Dashboard; shown: Branch[] }) {
  const t = useTranslations("dashboard.revenue");
  const locale = useLocale();
  const months = data.revenue.months;
  const [view, setView] = useState<"chart" | "table">("chart");
  const [picked, setPicked] = useState<string | null>(null);
  const month = months.find((m) => m.month === picked) ?? months.at(-1);
  const hasAny = months.some((m) => m.branches.length > 0);

  const senFor = (m: Month, branchId: string) => m.branches.find((b) => b.branchId === branchId)?.sen ?? 0;
  const rm = (sen: number) => (sen === 0 ? "—" : formatRm(sen, locale));
  const range =
    months.length > 0 ? `${formatMonth(months[0]!.month, locale)} – ${formatMonth(months.at(-1)!.month, locale)}` : "";

  return (
    <Block title={t("title")} note={range}>
      {!hasAny ? (
        <Quiet>{t("empty")}</Quiet>
      ) : (
        <div className="flex flex-col gap-5 rounded-[var(--radius)] bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Legend all={data.branches} shown={shown} />
            <ToggleButtonGroup
              aria-label={t("view")}
              size="sm"
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={[view]}
              onSelectionChange={(keys) => {
                const [next] = keys;
                if (next === "chart" || next === "table") setView(next);
              }}
            >
              <ToggleButton id="chart">{t("chart")}</ToggleButton>
              <ToggleButton id="table">{t("table")}</ToggleButton>
            </ToggleButtonGroup>
          </div>

          {view === "chart" ? (
            <Bars
              months={months}
              all={data.branches}
              shown={shown}
              picked={month?.month}
              onPick={setPicked}
              label={t("byMonth")}
              pickHint={t("pickHint")}
            />
          ) : (
            <Table variant="secondary">
              <Table.ScrollContainer>
                <Table.Content aria-label={t("byMonth")} className="min-w-[24rem]">
                  <Table.Header>
                    <Table.Column isRowHeader>{t("month")}</Table.Column>
                    {shown.map((b) => (
                      <Table.Column key={b.id} className="text-end">
                        {b.name}
                      </Table.Column>
                    ))}
                  </Table.Header>
                  <Table.Body>
                    {months.map((m) => (
                      <Table.Row key={m.month} id={m.month}>
                        {[
                          <Table.Cell key="month">{formatMonth(m.month, locale)}</Table.Cell>,
                          ...shown.map((b) => (
                            <Table.Cell key={b.id} className={num}>
                              {rm(senFor(m, b.id))}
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

          {month && <ByService month={month} shown={shown} />}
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
  picked: string | undefined;
  onPick: (month: string) => void;
  label: string;
  pickHint: string;
};

function Bars({ months, all, shown, picked, onPick, label, pickHint }: BarsProps) {
  const locale = useLocale();
  const segments = (m: Month) =>
    shown.map((b) => ({ branch: b, sen: m.branches.find((x) => x.branchId === b.id)?.sen ?? 0 }));
  // scale only: the tallest stack fills the plot
  const tallest = Math.max(1, ...months.map((m) => segments(m).reduce((s, x) => s + Math.max(0, x.sen), 0)));

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted">{pickHint}</p>
      <div
        role="group"
        aria-label={label}
        className="flex h-48 items-end gap-1 border-b border-separator bg-[linear-gradient(to_top,var(--separator)_1px,transparent_1px)] bg-[length:100%_25%] sm:gap-2"
      >
        {months.map((m) => {
          const parts = segments(m);
          const name = formatMonth(m.month, locale);
          const detail = parts.map((p) => `${p.branch.name} ${formatRm(p.sen, locale)}`).join(", ");
          const on = m.month === picked;
          return (
            <Tooltip key={m.month} delay={150} closeDelay={0}>
              <AriaToggleButton
                aria-label={`${name}: ${detail}`}
                isSelected={on}
                onChange={() => onPick(m.month)}
                className={`flex h-full min-w-0 flex-1 cursor-pointer flex-col justify-end gap-[2px] rounded-t-[4px] outline-none data-[focus-visible]:ring-2 data-[focus-visible]:ring-focus ${on ? "bg-default/70" : "hover:bg-default/40"}`}
              >
                {parts.map((p) => (
                  <span
                    key={p.branch.id}
                    data-series={seriesOf(all, p.branch.id)}
                    className="wg-bar block w-full first:rounded-t-[4px]"
                    style={{ height: `${(Math.max(0, p.sen) / tallest) * 100}%` }}
                  />
                ))}
              </AriaToggleButton>
              <Tooltip.Content className="flex flex-col gap-0.5 text-xs">
                <span className="font-semibold">{name}</span>
                {parts.map((p) => (
                  <span key={p.branch.id} className="tabular-nums">
                    {p.branch.name}: {formatRm(p.sen, locale)}
                  </span>
                ))}
              </Tooltip.Content>
            </Tooltip>
          );
        })}
      </div>
      <div aria-hidden className="flex gap-1 text-[11px] text-muted sm:gap-2">
        {months.map((m, i) => (
          <span
            key={m.month}
            className={`min-w-0 flex-1 truncate text-center ${i % 3 === 0 || i === months.length - 1 ? "" : "max-sm:invisible"}`}
          >
            {formatMonth(m.month, locale)}
          </span>
        ))}
      </div>
    </div>
  );
}

function ByService({ month, shown }: { month: Month; shown: Branch[] }) {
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
  const rows = shown.flatMap((b) => month.branches.find((x) => x.branchId === b.id)?.services ?? []);
  const codes = [...new Set(rows.map((s) => s.code))];
  const senFor = (branchId: string, code: string) =>
    month.branches.find((x) => x.branchId === branchId)?.services.find((s) => s.code === code)?.sen ?? 0;
  const label = t("byService", { month: formatMonth(month.month, locale) });

  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">{label}</h3>
      {codes.length === 0 ? (
        <Quiet>{t("noServices")}</Quiet>
      ) : (
        <Table variant="secondary">
          <Table.ScrollContainer>
            <Table.Content aria-label={label} className="min-w-[24rem]">
              <Table.Header>
                <Table.Column isRowHeader>{t("service")}</Table.Column>
                {shown.map((b) => (
                  <Table.Column key={b.id} className="text-end">
                    {b.name}
                  </Table.Column>
                ))}
              </Table.Header>
              <Table.Body>
                {codes.map((code) => (
                  <Table.Row key={code} id={code}>
                    {[
                      <Table.Cell key="service">{serviceName(code)}</Table.Cell>,
                      ...shown.map((b) => {
                        const sen = senFor(b.id, code);
                        return (
                          <Table.Cell key={b.id} className={num}>
                            {sen === 0 ? "—" : formatRm(sen, locale)}
                          </Table.Cell>
                        );
                      }),
                    ]}
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Content>
          </Table.ScrollContainer>
        </Table>
      )}
    </div>
  );
}
