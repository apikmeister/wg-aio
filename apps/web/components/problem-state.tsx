"use client";

import { Button } from "@heroui/react";
import { useTranslations } from "next-intl";
import { problemInfo } from "@/lib/api/browser";

export function ProblemState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const t = useTranslations("errors");
  const tStates = useTranslations("states");
  const { slug, traceId } = problemInfo(error);
  const title = slug === "network" ? t("network") : t.has(slug as "unknown") ? t(slug as "unknown") : t("unknown");
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-[var(--radius)] bg-surface p-5">
      <p className="font-semibold">{title}</p>
      <Button variant="secondary" size="sm" onPress={onRetry}>
        {tStates("retry")}
      </Button>
      {traceId && <p className="font-mono text-xs break-all text-muted">{t("traceId", { id: traceId })}</p>}
    </div>
  );
}
