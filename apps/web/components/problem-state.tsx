"use client";

import type { ReactNode } from "react";
import { Alert, Button } from "@heroui/react";
import { useTranslations } from "next-intl";
import { EmptyState, PageSkeleton } from "@/components/states";
import { problemInfo } from "@/lib/api/browser";
import type { ProblemInfo } from "@/lib/api/browser";

// the words for a backend problem, in the visitor's language; a screen's own "problems" messages come first
export function useProblemText(messages?: string | string[]) {
  const t = useTranslations("errors");
  const tAll = useTranslations();
  return ({ slug, attemptsLeft, retryAfterSeconds }: ProblemInfo): string => {
    const minutes = Math.max(1, Math.ceil((retryAfterSeconds ?? 60) / 60));
    const own = [messages ?? []]
      .flat()
      .map((m) => `${m}.problems.${slug}`)
      .find((key) => tAll.has(key));
    if (own) return tAll(own, { minutes, seconds: retryAfterSeconds ?? 60, count: attemptsLeft ?? 0 });
    if (slug === "wrong-code") return `${t("wrong-code")} ${t("attemptsLeft", { count: attemptsLeft ?? 0 })}`;
    if (slug === "locked" || slug === "too-many-requests") return t(slug, { minutes });
    if (slug === "too-soon") return t("too-soon", { seconds: retryAfterSeconds ?? 60 });
    if (slug === "bad-gateway") return t("badGateway");
    return t.has(slug as "unknown") ? t(slug as "unknown") : t("unknown");
  };
}

export function ProblemState({
  error,
  onRetry,
  messages,
}: {
  error: unknown;
  onRetry: () => void;
  // a screen's own "problems" messages, tried first
  messages?: string | undefined;
}) {
  const t = useTranslations("errors");
  const tStates = useTranslations("states");
  const problemText = useProblemText(messages);
  const problem = problemInfo(error);
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-[var(--radius)] bg-surface p-5">
      <p className="font-semibold">{problemText(problem)}</p>
      <Button variant="secondary" size="sm" onPress={onRetry}>
        {tStates("retry")}
      </Button>
      {showsTrace(problem) && (
        <p className="font-mono text-xs break-all text-muted">{t("traceId", { id: problem.traceId! })}</p>
      )}
    </div>
  );
}

// a screen's own words for a problem from its "problems" messages, else the general ones
export function ScreenProblem({
  error,
  messages,
  onRetry,
  texts = {},
}: {
  error: unknown;
  messages: string | string[];
  onRetry?: (() => void) | undefined;
  // words for a slug that need the screen's data, such as the server's Points rule
  texts?: Record<string, string>;
}) {
  const problemText = useProblemText(messages);
  if (!error) return null;
  const problem = problemInfo(error);
  return (
    <ProblemAlert
      problem={problem}
      text={texts[problem.slug] ?? problemText(problem)}
      onRetry={onRetry && isRetryable(problem) ? onRetry : undefined}
    />
  );
}

// a query still loading, refused or failed; once it has data the caller draws it
export function QueryState({
  query,
  rows = 4,
  skeleton,
  messages,
}: {
  query: { isPending: boolean; error: unknown; refetch: () => unknown };
  rows?: number;
  // a skeleton shaped like the screen, in place of plain rows
  skeleton?: ReactNode;
  messages?: string | undefined;
}) {
  const tStates = useTranslations("states");
  if (query.isPending && !query.error) return skeleton ?? <PageSkeleton label={tStates("loading")} rows={rows} />;
  if (problemInfo(query.error).slug === "forbidden") return <EmptyState title={tStates("refused")} />;
  return <ProblemState error={query.error} messages={messages} onRetry={() => void query.refetch()} />;
}

// failures worth trying again as they are; refusals and bad input aren't
export const isRetryable = ({ slug }: ProblemInfo) => ["internal", "bad-gateway", "network", "unknown"].includes(slug);

// only our own failures: a typo in a form isn't something to look up in the logs
const showsTrace = (problem: ProblemInfo) => !!problem.traceId && isRetryable(problem);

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
        {showsTrace(problem) && (
          <Alert.Description className="font-mono text-xs break-all">
            {t("traceId", { id: problem.traceId! })}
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
