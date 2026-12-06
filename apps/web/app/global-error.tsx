"use client";

import { useState } from "react";
import { COMPANIES } from "@/lib/companies";
import en from "@/messages/en.json";
import "./globals.css";

// replaces the root layout when that itself fails, so it carries its own banner and footer, in English
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [demo] = useState(() => typeof document !== "undefined" && document.documentElement.dataset.demo === "true");
  return (
    <html lang="en" className="light wg-light surf-public">
      <body className="flex min-h-dvh flex-col">
        {demo && (
          <div role="note" className="wg-demo-banner px-4 py-1.5 text-center text-xs font-semibold">
            {en.demo.banner}
          </div>
        )}
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
          <div role="alert" className="flex flex-col items-start gap-3">
            <h1 className="text-xl font-semibold">{en.states.errorTitle}</h1>
            {error.digest && <code className="font-mono text-sm">{error.digest}</code>}
            <button type="button" onClick={reset} className="rounded-xl bg-accent px-4 py-2 font-semibold">
              {en.states.retry}
            </button>
          </div>
        </main>
        <footer className="border-t border-separator px-4 py-6 text-xs text-muted">
          <p className="font-medium">{en.footer.credit}</p>
          <p>{COMPANIES.join(" · ")}</p>
        </footer>
      </body>
    </html>
  );
}
