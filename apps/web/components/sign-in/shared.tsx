"use client";

import { useEffect, useState } from "react";
import { Alert } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useProblemText } from "@/components/problem-state";
import { useTheme } from "@/components/theme";
import { problemInfo } from "@/lib/api/browser";
import type { ProblemInfo } from "@/lib/api/browser";
import { LANG_COOKIE, writePrefCookie } from "@/lib/prefs";
import type { Locale, Theme } from "@/lib/prefs";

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
  const problemText = useProblemText();
  if (!problem) return null;
  return (
    <Alert status="danger">
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Description>{problemText(problem)}</Alert.Description>
      </Alert.Content>
    </Alert>
  );
}

// the Login's own language and theme replace whatever the cookies said before
export function useSignedIn() {
  const router = useRouter();
  const { setTheme } = useTheme();
  return (me: { uiLanguage: Locale; theme: Theme }) => {
    writePrefCookie(LANG_COOKIE, me.uiLanguage);
    setTheme(me.theme);
    router.replace("/");
    router.refresh();
  };
}
