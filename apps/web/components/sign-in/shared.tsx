"use client";

import { useEffect, useState } from "react";
import { Alert } from "@heroui/react";
import { useTranslations } from "next-intl";
import { problemInfo } from "@/lib/api/browser";
import type { ProblemInfo } from "@/lib/api/browser";
import { LANG_COOKIE, writePrefCookie } from "@/lib/prefs";
import type { Locale } from "@/lib/prefs";

// seconds left until `until` (ms), ticking once a second
export function useCountdown(until: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [until]);
  return until ? Math.max(0, Math.ceil((until - now) / 1000)) : 0;
}

// the last problem, and whether a lockout is still running
export function useProblem() {
  const [problem, setProblem] = useState<ProblemInfo | null>(null);
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const lockLeft = useCountdown(lockedUntil);
  return {
    problem,
    locked: lockLeft > 0,
    clear: () => setProblem(null),
    fail: (error: unknown) => {
      const p = problemInfo(error);
      setProblem(p);
      if (p.slug === "locked") setLockedUntil(Date.now() + (p.retryAfterSeconds ?? 60) * 1000);
      return p;
    },
  };
}

export function ProblemAlert({ problem }: { problem: ProblemInfo | null }) {
  const t = useTranslations("errors");
  if (!problem) return null;

  const minutes = Math.max(1, Math.ceil((problem.retryAfterSeconds ?? 60) / 60));
  let text: string;
  if (problem.slug === "wrong-code") {
    text = `${t("wrong-code")} ${t("attemptsLeft", { count: problem.attemptsLeft ?? 0 })}`;
  } else if (problem.slug === "locked" || problem.slug === "too-many-requests") {
    text = t(problem.slug, { minutes });
  } else if (problem.slug === "too-soon") {
    text = t("too-soon", { seconds: problem.retryAfterSeconds ?? 60 });
  } else if (t.has(problem.slug as "unknown")) {
    text = t(problem.slug as "unknown");
  } else {
    text = t("unknown");
  }

  return (
    <Alert status="danger">
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Description>{text}</Alert.Description>
      </Alert.Content>
    </Alert>
  );
}

// the Login's language wins over whatever the cookie said before
export function rememberLanguage(language: Locale) {
  writePrefCookie(LANG_COOKIE, language);
}
