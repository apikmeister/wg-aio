"use client";

import { useTranslations } from "next-intl";
import { ProblemAlert, isRetryable } from "@/components/problem-state";
import { problemInfo } from "@/lib/api/browser";

// the server's refusal in the reader's words: the Member's or the staff's, else the shared ones
export function QuotationProblem({
  error,
  words,
  onRetry,
}: {
  error: unknown;
  words: "club.quotations.problems" | "quotations.problems" | "bookingDetail.problems" | "staffBooking.problems";
  onRetry?: () => void;
}) {
  const t = useTranslations(words);
  const problem = problemInfo(error);
  const text = t.has(problem.slug) ? t(problem.slug) : undefined;
  return <ProblemAlert problem={problem} text={text} onRetry={onRetry && isRetryable(problem) ? onRetry : undefined} />;
}
