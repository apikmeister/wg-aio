import { Table } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { formatRm, formatRmOrDash } from "@/lib/format";
import { NUM_CELL, useMethodName } from "./parts";
import type { Takings } from "./types";

type Row = Takings[number];
type Column = { key: string; figure: (r: Row) => string; lead?: boolean };

// reconciled as the backend sent it: no sums, nothing worked out here
export function TakingsTable({
  label,
  takings,
  noBranch = false,
}: {
  label: string;
  takings: Takings;
  noBranch?: boolean;
}) {
  const t = useTranslations("dashboard.takings");
  const methodName = useMethodName();
  const locale = useLocale();
  const any = (pick: (r: Row) => number) => takings.some((r) => pick(r) !== 0);

  // a column that's empty on every row says nothing, so it's left out
  const columns: Column[] = [
    { key: "net", figure: (r) => formatRm(r.sen, locale), lead: true },
    ...(any((r) => r.refundedSen)
      ? [
          { key: "taken", figure: (r: Row) => formatRm(r.paidSen, locale) },
          { key: "refunded", figure: (r: Row) => formatRmOrDash(r.refundedSen, locale) },
        ]
      : []),
    ...(any((r) => r.voidedSen) ? [{ key: "voided", figure: (r: Row) => formatRmOrDash(r.voidedSen, locale) }] : []),
    ...(any((r) => r.replacementSen)
      ? [{ key: "replaced", figure: (r: Row) => formatRmOrDash(r.replacementSen, locale) }]
      : []),
  ];

  return (
    <Table variant="secondary">
      <Table.ScrollContainer>
        <Table.Content aria-label={label} className={columns.length > 2 ? "wg-figures wg-lead" : ""}>
          <Table.Header>
            <Table.Column isRowHeader>{t("method")}</Table.Column>
            {columns.map((c) => (
              <Table.Column key={c.key} className="text-end">
                {t(c.key as "net")}
              </Table.Column>
            ))}
          </Table.Header>
          <Table.Body>
            {takings.map((row) => (
              <Table.Row key={row.method} id={row.method}>
                {[
                  <Table.Cell key="method" className="whitespace-nowrap">
                    {methodName(row.method, noBranch)}
                  </Table.Cell>,
                  ...columns.map((c) => (
                    <Table.Cell
                      key={c.key}
                      data-label={t(c.key as "net")}
                      className={`${NUM_CELL} ${c.lead ? "font-semibold" : ""}`}
                    >
                      {c.figure(row)}
                    </Table.Cell>
                  )),
                ]}
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Content>
      </Table.ScrollContainer>
    </Table>
  );
}
