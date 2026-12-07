"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/problem-state";
import { problemInfo } from "@/lib/api/browser";

// the check-in screens' own words for a problem, else the general ones
export function CheckInProblem({ error }: { error: unknown }) {
  const t = useTranslations("checkIn");
  if (!error) return null;
  const problem = problemInfo(error);
  const key = `problems.${problem.slug}`;
  return <ProblemAlert problem={problem} text={t.has(key) ? t(key as "problems.job-closed") : undefined} />;
}

export function Facts({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">{children}</dl>;
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="break-words font-medium">{children}</dd>
    </div>
  );
}
