"use client";

import type { ReactNode } from "react";
import { Button, Table } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Block, NUM_CELL } from "@/components/admin/dashboard/parts";
import { QueryState, ScreenProblem } from "@/components/problem-state";
import { CardsSkeleton, Done } from "@/components/states";
import { dataOrThrow } from "@/lib/api/browser";
import { saveFile } from "@/lib/reports";

export type FigureRow = { key: string; cells: ReactNode[]; isTotal?: boolean; isAside?: boolean };

// the first column names the row, the rest are the server's figures as they came
export function FiguresTable({
  label,
  head,
  rows,
  total,
  minWidth = "sm:min-w-[26rem]",
  lead = false,
}: {
  label: string;
  head: string[];
  rows: FigureRow[];
  total?: ReactNode[] | undefined;
  minWidth?: "sm:min-w-[20rem]" | "sm:min-w-[26rem]" | "sm:min-w-[32rem]" | "sm:min-w-[40rem]";
  // the second column is the one that matters, so it leads on a phone too
  lead?: boolean;
}) {
  const all: FigureRow[] = total ? [...rows, { key: "total", cells: total, isTotal: true }] : rows;
  return (
    <Table variant="secondary">
      <Table.ScrollContainer>
        <Table.Content
          aria-label={label}
          className={`${minWidth} ${head.length > 2 ? "wg-figures" : ""} ${lead && head.length > 2 ? "wg-lead" : ""}`}
        >
          <Table.Header>
            {head.map((h, i) => (
              <Table.Column key={h} isRowHeader={i === 0} className={i === 0 ? "" : "text-end"}>
                {h}
              </Table.Column>
            ))}
          </Table.Header>
          <Table.Body>
            {all.map((row) => (
              <Table.Row
                key={row.key}
                id={row.key}
                className={row.isTotal ? "font-semibold" : row.isAside ? "text-muted" : ""}
              >
                {row.cells.map((c, i) => (
                  <Table.Cell
                    key={i}
                    data-label={i === 0 ? undefined : head[i]}
                    className={i === 0 ? "whitespace-nowrap" : `${NUM_CELL} ${lead && i === 1 ? "font-semibold" : ""}`}
                  >
                    {c}
                  </Table.Cell>
                ))}
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Content>
      </Table.ScrollContainer>
    </Table>
  );
}

type Fetched<T> = Promise<{ data?: T | undefined; error?: unknown }>;

export const useReport = <T,>(key: QueryKey, fetch: () => Fetched<T>) =>
  useQuery({ queryKey: ["admin", "reports", ...key], queryFn: () => dataOrThrow(fetch()) as Promise<T> });

// one Report: its heading and range, the Owner's export, then its figures once they've come
export function ReportBlock<T>({
  title,
  report,
  note,
  action,
  children,
}: {
  title: string;
  report: { data: T | undefined; isPending: boolean; error: unknown; refetch: () => unknown };
  note?: ((data: T) => string) | undefined;
  action?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  const t = useTranslations("reports");
  const { data } = report;
  return (
    <Block title={title} note={data !== undefined && note ? note(data) : undefined} action={action}>
      {data === undefined ? (
        <QueryState
          query={report}
          messages="reports"
          skeleton={<CardsSkeleton label={t("loadingReport", { report: title })} heights={["h-40"]} />}
        />
      ) : (
        children(data)
      )}
    </Block>
  );
}

// the Owner's CSV of finished days, which the server reads from the rollups and audits
export function ExportButton({ label, file, run }: { label: string; file: string; run: () => Fetched<Blob> }) {
  const t = useTranslations("reports");
  const exporting = useMutation({
    mutationFn: () => dataOrThrow(run()) as Promise<Blob>,
    onSuccess: (blob) => saveFile(blob, file),
  });
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        variant="secondary"
        size="sm"
        aria-label={t("exportReport", { report: label })}
        isPending={exporting.isPending}
        onPress={() => exporting.mutate()}
      >
        {t("export")}
      </Button>
      {exporting.isSuccess && <Done>{t("exported", { file })}</Done>}
      <ScreenProblem error={exporting.error} messages="reports" />
    </div>
  );
}
