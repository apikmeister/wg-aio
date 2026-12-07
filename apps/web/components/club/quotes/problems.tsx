"use client";

import { useTranslations } from "next-intl";
import { ProblemAlert, isRetryable } from "@/components/problem-state";
import { problemInfo } from "@/lib/api/browser";

// the server's refusal in the Member's words, falling back to the shared ones
export function QuoteProblem({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const t = useTranslations("club.quotes.problems");
  const problem = problemInfo(error);
  const text = t.has(problem.slug as "not-found") ? t(problem.slug as "not-found") : undefined;
  return <ProblemAlert problem={problem} text={text} onRetry={onRetry && isRetryable(problem) ? onRetry : undefined} />;
}
