"use client";

import { useState } from "react";
import "./globals.css";

// replaces the root layout when that itself fails, so it carries its own banner and footer, in English
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [demo] = useState(() => typeof document !== "undefined" && document.documentElement.dataset.demo === "true");
  return (
    <html lang="en" className="light wg-light surf-public">
      <body className="flex min-h-dvh flex-col">
        {demo && (
          <div role="note" className="wg-demo-banner px-4 py-1.5 text-center text-xs font-semibold">
            Demo. Every name, phone number and booking here is made up.
          </div>
        )}
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
          <div role="alert" className="flex flex-col items-start gap-3">
            <h1 className="text-xl font-semibold">Something went wrong</h1>
            {error.digest && <code className="font-mono text-sm">{error.digest}</code>}
            <button type="button" onClick={reset} className="rounded-xl bg-accent px-4 py-2 font-semibold">
              Try again
            </button>
          </div>
        </main>
        <footer className="border-t border-separator px-4 py-6 text-xs text-muted">
          <p className="font-medium">Concept prototype by Fiqvis, not an official Wheelersgate system</p>
          <p>WG Detailing Sdn Bhd · Wheelersgate Automotives (M) Sdn Bhd</p>
        </footer>
      </body>
    </html>
  );
}
