"use client";

import { useState } from "react";
import { useApplySavedPrefs } from "@/components/saved-prefs";
import { problemInfo } from "@/lib/api/browser";
import type { ProblemInfo } from "@/lib/api/browser";
import { useCountdown } from "@/lib/countdown";
import type { Locale, ThemeChoice } from "@/lib/prefs";
import { safeReturnTo } from "@/lib/return-to";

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

// the Login's own language and theme replace whatever the cookies said before
export function useSignedIn(returnTo: string | null = null) {
  const apply = useApplySavedPrefs();
  return (me: { uiLanguage: Locale; theme: ThemeChoice }) => apply(me, safeReturnTo(returnTo) ?? "/");
}
