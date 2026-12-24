import { Table } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { formatRm, formatRmOrDash } from "@/lib/format";
import { NUM_CELL } from "./parts";
import type { Takings } from "./types";

// reconciled as the backend sent it: no sums, nothing worked out here
export function TakingsTable({ label, takings }: { label: string; takings: Takings }) {
  const t = useTranslations("dashboard.takings");
  const tMethod = useTranslations("dashboard.methods");
  const locale = useLocale();

  return (
    <Table variant="secondary">
      <Table.ScrollContainer>
        <Table.Content aria-label={label} className="wg-figures sm:min-w-[26rem]">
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
                <Table.Cell data-label={t("taken")} className={`${NUM_CELL} font-semibold`}>
                  {formatRm(row.sen, locale)}
                </Table.Cell>
                <Table.Cell data-label={t("refunded")} className={NUM_CELL}>
                  {formatRmOrDash(row.refundedSen, locale)}
                </Table.Cell>
                <Table.Cell data-label={t("voided")} className={NUM_CELL}>
                  {formatRmOrDash(row.voidedSen, locale)}
                </Table.Cell>
                <Table.Cell data-label={t("replaced")} className={NUM_CELL}>
                  {formatRmOrDash(row.replacementSen, locale)}
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Content>
      </Table.ScrollContainer>
    </Table>
  );
}
