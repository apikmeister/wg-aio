import { Table } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { formatRm } from "@/lib/format";
import type { Takings } from "./types";

// reconciled as the backend sent it: no sums, nothing worked out here
export function TakingsTable({ label, takings }: { label: string; takings: Takings }) {
  const t = useTranslations("dashboard.takings");
  const tMethod = useTranslations("dashboard.methods");
  const locale = useLocale();
  const rm = (sen: number) => (sen === 0 ? "—" : formatRm(sen, locale));
  const num = "text-end tabular-nums whitespace-nowrap";

  return (
    <Table variant="secondary">
      <Table.ScrollContainer>
        <Table.Content aria-label={label} className="min-w-[26rem]">
          <Table.Header>
            <Table.Column isRowHeader>{t("method")}</Table.Column>
            <Table.Column className="text-end">{t("taken")}</Table.Column>
            <Table.Column className="text-end">{t("refunded")}</Table.Column>
            <Table.Column className="text-end">{t("voided")}</Table.Column>
            <Table.Column className="text-end">{t("replaced")}</Table.Column>
          </Table.Header>
          <Table.Body>
            {takings.map((row) => (
              <Table.Row key={row.method} id={row.method}>
                <Table.Cell className="whitespace-nowrap">{tMethod(row.method)}</Table.Cell>
                <Table.Cell className={`${num} font-semibold`}>{formatRm(row.sen, locale)}</Table.Cell>
                <Table.Cell className={num}>{rm(row.refundedSen)}</Table.Cell>
                <Table.Cell className={num}>{rm(row.voidedSen)}</Table.Cell>
                <Table.Cell className={num}>{rm(row.replacementSen)}</Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Content>
      </Table.ScrollContainer>
    </Table>
  );
}
