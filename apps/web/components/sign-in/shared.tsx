"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTheme } from "@/components/theme";
import { problemInfo } from "@/lib/api/browser";
import type { ProblemInfo } from "@/lib/api/browser";
import { useCountdown } from "@/lib/countdown";
import { LANG_COOKIE, writePrefCookie } from "@/lib/prefs";
import type { Locale, Theme } from "@/lib/prefs";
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
  const router = useRouter();
  const { setTheme } = useTheme();
  return (me: { uiLanguage: Locale; theme: Theme }) => {
    writePrefCookie(LANG_COOKIE, me.uiLanguage);
    setTheme(me.theme);
    router.replace(safeReturnTo(returnTo) ?? "/");
    router.refresh();
  };
}
