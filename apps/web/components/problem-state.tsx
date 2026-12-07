"use client";

import { Alert, Button } from "@heroui/react";
import { useTranslations } from "next-intl";
import { problemInfo } from "@/lib/api/browser";
import type { ProblemInfo } from "@/lib/api/browser";

// the words for a backend problem, in the visitor's language
export function useProblemText() {
  const t = useTranslations("errors");
  return ({ slug, attemptsLeft, retryAfterSeconds }: ProblemInfo): string => {
    const minutes = Math.max(1, Math.ceil((retryAfterSeconds ?? 60) / 60));
    if (slug === "wrong-code") return `${t("wrong-code")} ${t("attemptsLeft", { count: attemptsLeft ?? 0 })}`;
    if (slug === "locked" || slug === "too-many-requests") return t(slug, { minutes });
    if (slug === "too-soon") return t("too-soon", { seconds: retryAfterSeconds ?? 60 });
    if (slug === "bad-gateway") return t("badGateway");
    return t.has(slug as "unknown") ? t(slug as "unknown") : t("unknown");
  };
}

export function ProblemState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const t = useTranslations("errors");
  const tStates = useTranslations("states");
  const problemText = useProblemText();
  const problem = problemInfo(error);
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-[var(--radius)] bg-surface p-5">
      <p className="font-semibold">{problemText(problem)}</p>
      <Button variant="secondary" size="sm" onPress={onRetry}>
        {tStates("retry")}
      </Button>
      {problem.traceId && (
        <p className="font-mono text-xs break-all text-muted">{t("traceId", { id: problem.traceId })}</p>
      )}
    </div>
  );
}

// a screen's own words for a problem from its "problems" messages, else the general ones
export function ScreenProblem({
  error,
  messages,
  onRetry,
}: {
  error: unknown;
  messages: string;
  onRetry?: (() => void) | undefined;
}) {
  const t = useTranslations(messages);
  if (!error) return null;
  const problem = problemInfo(error);
  const key = `problems.${problem.slug}`;
  return (
    <ProblemAlert
      problem={problem}
      text={t.has(key) ? t(key) : undefined}
      onRetry={onRetry && isRetryable(problem) ? onRetry : undefined}
    />
  );
}

// failures worth trying again as they are; refusals and bad input aren't
export const isRetryable = ({ slug }: ProblemInfo) => ["internal", "bad-gateway", "network", "unknown"].includes(slug);

export function ProblemAlert({
  problem,
  text,
  details = [],
  onRetry,
}: {
  problem: ProblemInfo | null;
  text?: string | undefined;
  details?: string[];
  onRetry?: (() => void) | undefined;
}) {
  const t = useTranslations("errors");
  const tStates = useTranslations("states");
  const problemText = useProblemText();
  if (!problem) return null;
  return (
    <Alert status="danger">
      <Alert.Indicator />
      <Alert.Content className="flex flex-col items-start gap-1">
        <Alert.Title>{text ?? problemText(problem)}</Alert.Title>
        {details.map((d) => (
          <Alert.Description key={d}>{d}</Alert.Description>
        ))}
        {problem.traceId && (
          <Alert.Description className="font-mono text-xs break-all">
            {t("traceId", { id: problem.traceId })}
          </Alert.Description>
        )}
        {onRetry && (
          <Button variant="secondary" size="sm" className="mt-1" onPress={onRetry}>
            {tStates("retry")}
          </Button>
        )}
      </Alert.Content>
    </Alert>
  );
}
