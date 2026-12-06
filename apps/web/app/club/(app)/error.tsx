"use client";

import { ErrorView } from "@/components/error-view";

export default function MemberError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorView digest={error.digest} reset={reset} />;
}
