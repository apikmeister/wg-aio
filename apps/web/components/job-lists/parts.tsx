"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { buttonVariants } from "@heroui/styles";
import { useLocale, useTranslations } from "next-intl";
import { ProblemTag } from "@/components/jobs/problem-tag";
import { StepChip } from "@/components/jobs/step-chip";
import { linkStyle } from "@/components/links";
import { Plate } from "@/components/plate";
import { useBranches } from "@/components/staff/queries";
import { branchName } from "@/lib/board";
import type { AdminBranch } from "@/lib/board";
import type { Json } from "@/lib/club";
import { formatMyt, formatMytRange } from "@/lib/demo-time";
import { useVehicleLabel } from "@/lib/labels";

export type JobListItem = Json<"/api/admin/jobs", "get">["jobs"][number];

export type BranchChoice = { branches: AdminBranch[]; branch: AdminBranch };

// the Branch the address asks for, else the first the server lists; Branch staff only ever get their own
export function useBranchChoice(asked: string | undefined) {
  const query = useBranches();
  const branches = query.data?.branches ?? [];
  const branch = branches.find((b) => b.id === asked) ?? branches[0];
  const choice: BranchChoice | null = branch ? { branches, branch } : null;
  return { query, choice };
}

export function BranchPicker({ choice, href }: { choice: BranchChoice; href: (branchId: string) => string }) {
  const t = useTranslations("jobLists");
  const locale = useLocale();
  if (choice.branches.length < 2) return null;
  const link = buttonVariants({ variant: "secondary", size: "sm" });
  return (
    <nav aria-label={t("branches")} className="flex flex-wrap gap-2">
      {choice.branches.map((b) => (
        <Link
          key={b.id}
          href={href(b.id)}
          aria-current={b.id === choice.branch.id ? "page" : undefined}
          className={`${link} aria-[current=page]:bg-foreground aria-[current=page]:text-background`}
        >
          {branchName(b, locale)}
        </Link>
      ))}
    </nav>
  );
}

// a Detailer opens their own view of the Job
export const jobHref = (id: string, detailer: boolean) => (detailer ? `/my-jobs/${id}` : `/jobs/${id}`);

export function JobRow({ job, href }: { job: JobListItem; href: string }) {
  const t = useTranslations("jobLists");
  const tStep = useTranslations("dashboard.steps");
  const locale = useLocale();
  const vehicleLabel = useVehicleLabel();
  return (
    <li className="relative flex flex-col gap-2 rounded-[var(--radius)] border border-border bg-surface p-4 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-focus hover:border-accent">
      <span className="flex items-start justify-between gap-2 text-sm text-muted">
        <span className="tabular-nums">
          {formatMyt(job.start, locale, "date")} · {formatMytRange(job.start, job.end, locale)} ·{" "}
          {t("bay", { code: job.bay.code })}
        </span>
        <span className="flex flex-wrap justify-end gap-1">
          {job.openProblem && <ProblemTag />}
          <StepChip step={job.step} label={tStep(job.step)} />
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-2">
        {job.vehicle.plate && <Plate size="full">{job.vehicle.plate}</Plate>}
        <Link
          href={href}
          className="wg-display text-lg font-bold break-words outline-none after:absolute after:inset-0"
        >
          {/* the plate is in its tile, unless it's all there is to name the car by */}
          {vehicleLabel({ ...job.vehicle, plate: job.vehicle.make || job.vehicle.model ? null : job.vehicle.plate })}
        </Link>
      </span>
      <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
        <span className="break-words">{job.customer.name ?? job.customer.firstName}</span>
        <span className={job.detailer ? "break-words" : "text-muted"}>
          {job.detailer ? t("detailerIs", { name: job.detailer.name }) : t("noDetailer")}
        </span>
      </span>
      <span className="font-mono text-xs text-muted">{job.code}</span>
    </li>
  );
}

// the title always; the Branch and the link to the other list once the server has let this actor in
export function ListHeader({
  title,
  lead = null,
  link = null,
  oneLine = false,
}: {
  title: ReactNode;
  lead?: string | null;
  link?: { href: string; label: ReactNode } | null;
  // the lead beside the title rather than under it, except on a phone
  oneLine?: boolean;
}) {
  return (
    <div
      className={`flex flex-wrap justify-between gap-x-4 ${oneLine ? "items-baseline gap-y-1" : "items-end gap-y-2"}`}
    >
      <div className={oneLine ? "contents" : "flex min-w-0 flex-col gap-1"}>
        <h1 className={`wg-display text-2xl font-bold ${oneLine ? "w-full sm:w-auto" : ""}`}>{title}</h1>
        {lead && <p className="text-muted">{lead}</p>}
      </div>
      {link && (
        <Link href={link.href} className={`${linkStyle} ${oneLine ? "ml-auto inline-flex items-center gap-1" : ""}`}>
          {link.label}
        </Link>
      )}
    </div>
  );
}

export function ListPage({ wide = false, children }: { wide?: boolean; children: ReactNode }) {
  return <div className={`flex w-full flex-col gap-4 ${wide ? "" : "mx-auto max-w-xl"}`}>{children}</div>;
}
