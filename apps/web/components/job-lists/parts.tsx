"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Chip, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { ProblemState } from "@/components/problem-state";
import { useBranches } from "@/components/staff/queries";
import { EmptyState, PageSkeleton } from "@/components/states";
import { problemInfo } from "@/lib/api/browser";
import { branchName } from "@/lib/board";
import type { AdminBranch } from "@/lib/board";
import type { Json } from "@/lib/club";
import { formatMyt, formatMytRange } from "@/lib/demo-time";
import { useVehicleLabel } from "@/lib/labels";

export type JobListItem = Json<"/api/admin/jobs", "get">["jobs"][number];
type Step = JobListItem["step"];

// the Owner picks one; Branch staff only ever get their own
export function useBranchChoice() {
  const branches = useBranches();
  const [picked, setPicked] = useState<string | null>(null);
  const list = branches.data?.branches ?? [];
  const branch = list.find((b) => b.id === picked) ?? list[0];
  return { branches, list, branch, pick: setPicked };
}

export function BranchPicker({
  branches,
  branch,
  onPick,
}: {
  branches: AdminBranch[];
  branch: AdminBranch;
  onPick: (id: string) => void;
}) {
  const t = useTranslations("jobLists");
  const locale = useLocale();
  if (branches.length < 2) return null;
  return (
    <ToggleButtonGroup
      aria-label={t("branch")}
      selectionMode="single"
      disallowEmptySelection
      size="sm"
      className="flex-wrap"
      selectedKeys={[branch.id]}
      onSelectionChange={(keys) => {
        const [id] = keys;
        if (typeof id === "string") onPick(id);
      }}
    >
      {branches.map((b) => (
        <ToggleButton key={b.id} id={b.id}>
          {branchName(b, locale)}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}

export function StepChip({ step }: { step: Step }) {
  const t = useTranslations("dashboard.steps");
  return (
    <Chip size="sm" variant="soft" color={step === "in_progress" ? "accent" : "default"}>
      {t(step)}
    </Chip>
  );
}

// plain text for now: the Job screen comes in a later build
export function JobRow({ job, withDate = false }: { job: JobListItem; withDate?: boolean }) {
  const t = useTranslations("jobLists");
  const locale = useLocale();
  const vehicleLabel = useVehicleLabel();
  return (
    <li className="flex flex-col gap-2 rounded-[var(--radius)] border border-border bg-surface p-4">
      <span className="flex items-start justify-between gap-2 text-sm text-muted">
        <span className="tabular-nums">
          {withDate && `${formatMyt(job.start, locale, "date")} · `}
          {formatMytRange(job.start, job.end, locale)} · {t("bay", { code: job.bay.code })}
        </span>
        <StepChip step={job.step} />
      </span>
      <span className="wg-display text-lg font-bold break-words">{vehicleLabel(job.vehicle)}</span>
      <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
        <span className="break-words">{job.customer.name ?? job.customer.firstName}</span>
        <span className={job.detailer ? "break-words" : "text-muted"}>{job.detailer?.name ?? t("noDetailer")}</span>
      </span>
      <span className="font-mono text-xs text-muted">{job.code}</span>
    </li>
  );
}

// loading, refused or failed, the same way on both lists
export function ListState({ query }: { query: { isPending: boolean; error: unknown; refetch: () => unknown } }) {
  const t = useTranslations("jobLists");
  const tStates = useTranslations("states");
  if (query.isPending && !query.error) return <PageSkeleton label={tStates("loading")} rows={3} />;
  if (problemInfo(query.error).slug === "forbidden") return <EmptyState title={t("refused")} />;
  return <ProblemState error={query.error} onRetry={() => void query.refetch()} />;
}

export function ListHeader({ title, lead, link }: { title: string; lead: ReactNode; link: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{title}</h1>
        {lead && <p className="text-muted">{lead}</p>}
      </div>
      {link}
    </div>
  );
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="text-sm font-semibold underline underline-offset-4">
      {children}
    </Link>
  );
}
