"use client";

import { useEffect, useRef, useState } from "react";
import { Disclosure, Table, ToggleButton, ToggleButtonGroup, Tooltip } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ToggleButton as AriaToggleButton } from "react-aria-components";
import { api, dataOrThrow } from "@/lib/api/browser";
import { formatMonth, formatRm, formatRmOrDash } from "@/lib/format";
import { isLocale } from "@/lib/prefs";
import { Block, MutedText, NUM_CELL } from "./parts";
import type { Branch, Dashboard, ViewProps } from "./types";

type Month = Dashboard["revenue"]["months"][number];

// series colour follows the Branch's place in the full list, never the filtered one
const seriesOf = (all: Branch[], id: string) => String(all.findIndex((b) => b.id === id) + 1);

const branchIn = (m: Month, branchId: string) => m.branches.find((b) => b.branchId === branchId);
const senOf = (m: Month, branchId: string) => branchIn(m, branchId)?.sen ?? 0;

export function Revenue({ view }: ViewProps) {
  const t = useTranslations("dashboard.revenue");
  const locale = useLocale();
  const { data, branches: shown } = view;
  const months = data.revenue.months;
  const [chartOrTable, setChartOrTable] = useState<"chart" | "table">("chart");
  const [picked, setPicked] = useState<string | null>(null);
  const pickedMonth = (months.find((m) => m.month === picked) ?? months.at(-1))?.month;
  const hasAny = months.some((m) => m.branches.length > 0);
  const range =
    months.length > 0 ? `${formatMonth(months[0]!.month, locale)} – ${formatMonth(months.at(-1)!.month, locale)}` : "";

  return (
    <Block title={t("title")} note={range}>
      {!hasAny ? (
        <MutedText>{t("empty")}</MutedText>
      ) : (
        <div className="flex min-w-0 flex-col gap-5 rounded-[var(--radius)] bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Legend all={data.branches} shown={shown} />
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
            <Bars
              months={months}
              all={data.branches}
              shown={shown}
              picked={pickedMonth}
              onPick={setPicked}
              label={t("byMonth")}
              pickHint={t("pickHint")}
            />
          ) : (
            <Table variant="secondary">
              <Table.ScrollContainer>
                <Table.Content
                  aria-label={t("byMonth")}
                  className={`sm:min-w-[24rem] ${shown.length > 2 ? "wg-figures" : ""}`}
                >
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

          <ByService months={months} shown={shown} picked={pickedMonth} />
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
  const segments = (m: Month) => shown.map((b) => ({ branch: b, sen: senOf(m, b.id) }));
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
          const isPicked = m.month === picked;
          return (
            <Tooltip key={m.month} delay={150} closeDelay={0}>
              <AriaToggleButton
                aria-label={`${name}: ${detail}`}
                isSelected={isPicked}
                onChange={() => onPick(m.month)}
                className={`flex h-full min-w-0 flex-1 cursor-pointer flex-col justify-end gap-[2px] rounded-t-[4px] outline-none data-[focus-visible]:ring-2 data-[focus-visible]:ring-focus ${isPicked ? "bg-default/70" : "hover:bg-default/40"}`}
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
            className={`min-w-0 flex-1 text-center max-sm:flex max-sm:justify-center max-sm:whitespace-nowrap sm:truncate ${i % 3 === 0 || i === months.length - 1 ? "" : "max-sm:invisible"}`}
          >
            {formatMonth(m.month, locale)}
          </span>
        ))}
      </div>
    </div>
  );
}

function ByService({ months, shown, picked }: { months: Month[]; shown: Branch[]; picked: string | undefined }) {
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
  // a row for every Service a Branch took money for in any of the months
  const rows = shown.flatMap((branch) =>
    [...new Set(months.flatMap((m) => branchIn(m, branch.id)?.services.map((s) => s.code) ?? []))].map((code) => ({
      branch,
      code,
    })),
  );
  const senFor = (m: Month, branchId: string, code: string) =>
    branchIn(m, branchId)?.services.find((s) => s.code === code)?.sen ?? 0;
  const pickedAt = months.findIndex((m) => m.month === picked);
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  // keep the picked month's column in sight
  useEffect(() => {
    const cell = box.current?.querySelectorAll<HTMLElement>("thead th")[pickedAt + 2];
    let scroller = cell?.parentElement;
    while (scroller && scroller !== box.current && scroller.scrollWidth <= scroller.clientWidth) {
      scroller = scroller.parentElement;
    }
    if (!cell || !scroller || scroller === box.current) return;
    const left = cell.offsetLeft;
    const right = left + cell.offsetWidth;
    if (right > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = right - scroller.clientWidth;
    else if (left < scroller.scrollLeft) scroller.scrollLeft = left;
  }, [pickedAt, rows.length, open]);

  const pickedCell = (i: number) => (i === pickedAt ? "bg-default/60" : "");

  return (
    <Disclosure isExpanded={open} onExpandedChange={setOpen} className="min-w-0">
      <Disclosure.Heading>
        <Disclosure.Trigger className="flex items-center gap-2 text-sm font-semibold">
          {t(open ? "hideByService" : "showByService")}
          <Disclosure.Indicator />
        </Disclosure.Trigger>
      </Disclosure.Heading>
      <Disclosure.Content>
        <Disclosure.Body>
          <div ref={box} className="flex min-w-0 flex-col gap-2 pt-3">
            {rows.length === 0 ? (
              <MutedText>{t("noServices")}</MutedText>
            ) : (
              <Table variant="secondary">
                <Table.ScrollContainer>
                  <Table.Content aria-label={t("byService")} className="sm:min-w-[24rem]">
                    <Table.Header>
                      <Table.Column isRowHeader>{t("branch")}</Table.Column>
                      <Table.Column isRowHeader>{t("service")}</Table.Column>
                      {months.map((m, i) => (
                        <Table.Column key={m.month} className={`text-end whitespace-nowrap ${pickedCell(i)}`}>
                          {formatMonth(m.month, locale)}
                        </Table.Column>
                      ))}
                    </Table.Header>
                    <Table.Body>
                      {rows.map(({ branch, code }) => (
                        <Table.Row key={`${branch.id}-${code}`} id={`${branch.id}-${code}`}>
                          {[
                            <Table.Cell key="branch" className="whitespace-nowrap">
                              {branch.name}
                            </Table.Cell>,
                            <Table.Cell key="service" className="whitespace-nowrap">
                              {serviceName(code)}
                            </Table.Cell>,
                            ...months.map((m, i) => (
                              <Table.Cell key={m.month} className={`${NUM_CELL} ${pickedCell(i)}`}>
                                {formatRmOrDash(senFor(m, branch.id, code), locale)}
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
          </div>
        </Disclosure.Body>
      </Disclosure.Content>
    </Disclosure>
  );
}
