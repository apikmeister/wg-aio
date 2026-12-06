"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ProblemAlert, ProblemState, isRetryable } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { problemInfo } from "@/lib/api/browser";

export type Field = "displayName" | "email" | "phone" | "role" | "language" | "branchId";

// the wording for each field a validation problem names
export function useFieldErrors(error: unknown) {
  const t = useTranslations("staff.fieldErrors");
  const raw = (error as { errors?: unknown } | null)?.errors;
  const paths = Array.isArray(raw) ? raw.map((e) => (e as { path?: unknown } | null)?.path) : [];
  return (field: Field) => (paths.includes(field) ? t(field) : undefined);
}

// the Staff wording for a problem, if it has its own
function useStaffProblemText() {
  const t = useTranslations("staff.problems");
  return (error: unknown) => {
    const { slug } = problemInfo(error);
    return t.has(slug as "forbidden") ? t(slug as "forbidden") : undefined;
  };
}

export function StaffProblem({
  error,
  details = [],
  onRetry,
}: {
  error: unknown;
  details?: (string | undefined)[];
  onRetry?: () => void;
}) {
  const staffText = useStaffProblemText();
  if (!error) return null;
  const problem = problemInfo(error);
  return (
    <ProblemAlert
      problem={problem}
      text={staffText(error)}
      details={details.filter((d): d is string => !!d)}
      onRetry={onRetry && isRetryable(problem) ? onRetry : undefined}
    />
  );
}

// loading, refused or failed; null once every query is in
export function StaffLoadState({ queries }: { queries: UseQueryResult[] }) {
  const t = useTranslations("staff");
  const tStates = useTranslations("states");
  if (queries.some((q) => q.isPending)) return <PageSkeleton label={tStates("loading")} />;
  const failed = queries.find((q) => q.isError);
  if (!failed) return null;
  if (problemInfo(failed.error).slug === "forbidden") return <EmptyState title={t("problems.forbidden")} />;
  return <ProblemState error={failed.error} onRetry={() => void failed.refetch()} />;
}
