"use client";

import { Button } from "@heroui/react";
import { useTranslations } from "next-intl";

export function ErrorView({ digest, reset }: { digest?: string | undefined; reset: () => void }) {
  const t = useTranslations("states");
  return (
    <div role="alert" className="flex flex-col items-start gap-3 rounded-[var(--radius)] bg-surface p-6">
      <h1 className="wg-display text-xl font-semibold">{t("errorTitle")}</h1>
      <p className="max-w-prose text-sm text-muted">
        {t("errorBody")} {digest && <code className="font-mono text-foreground">{digest}</code>}
      </p>
      <Button variant="primary" onPress={reset}>
        {t("retry")}
      </Button>
    </div>
  );
}
