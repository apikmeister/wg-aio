"use client";

import { Button, Skeleton, Table } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { NUM_CELL } from "@/components/admin/dashboard/parts";
import { ScreenProblem } from "@/components/problem-state";
import { Done, EmptyState } from "@/components/states";
import { dataOrThrow, problemInfo } from "@/lib/api/browser";
import { saveFile } from "@/lib/reports";

export type FigureRow = { key: string; cells: string[] };

// the first column names the row, the rest are the server's figures as they came
export function FiguresTable({
  label,
  head,
  rows,
  total,
  minWidth = "min-w-[26rem]",
}: {
  label: string;
  head: string[];
  rows: FigureRow[];
  total?: string[] | undefined;
  minWidth?: "min-w-[20rem]" | "min-w-[26rem]" | "min-w-[32rem]";
}) {
  const all = total ? [...rows, { key: "total", cells: total }] : rows;
  return (
    <Table variant="secondary">
      <Table.ScrollContainer>
        <Table.Content aria-label={label} className={minWidth}>
          <Table.Header>
            {head.map((h, i) => (
              <Table.Column key={h} isRowHeader={i === 0} className={i === 0 ? "" : "text-end"}>
                {h}
              </Table.Column>
            ))}
          </Table.Header>
          <Table.Body>
            {all.map((row) => (
              <Table.Row key={row.key} id={row.key} className={row.key === "total" ? "font-semibold" : ""}>
                {row.cells.map((c, i) => (
                  <Table.Cell key={i} className={i === 0 ? "whitespace-nowrap" : NUM_CELL}>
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

// one Report still loading, refused or failed
export function ReportState({
  query,
  label,
}: {
  query: { isPending: boolean; error: unknown; refetch: () => unknown };
  label: string;
}) {
  const t = useTranslations("reports");
  if (query.isPending && !query.error) {
    return (
      <div role="status" aria-label={t("loadingReport", { report: label })} className="flex flex-col gap-2">
        <Skeleton className="h-9 w-full rounded-[var(--radius)]" />
        <Skeleton className="h-28 w-full rounded-[var(--radius)]" />
      </div>
    );
  }
  if (problemInfo(query.error).slug === "forbidden") return <EmptyState title={t("refused")} />;
  return <ScreenProblem error={query.error} messages="reports" onRetry={() => void query.refetch()} />;
}

export function ReportsSkeleton({ label }: { label: string }) {
  const bar = "rounded-[var(--radius)]";
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-3">
        <Skeleton className={`h-14 w-40 ${bar}`} />
        <Skeleton className={`h-14 w-40 ${bar}`} />
      </div>
      <Skeleton className={`h-64 ${bar}`} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Skeleton className={`h-40 ${bar}`} />
        <Skeleton className={`h-40 ${bar}`} />
      </div>
    </div>
  );
}

// the Owner's CSV of finished days, which the server reads from the rollups and audits
export function ExportButton({
  label,
  file,
  run,
}: {
  label: string;
  file: string;
  run: () => Promise<{ data?: Blob | undefined; error?: unknown }>;
}) {
  const t = useTranslations("reports");
  const exporting = useMutation({
    mutationFn: () => dataOrThrow(run()),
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
