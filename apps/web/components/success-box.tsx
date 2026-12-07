import type { ReactNode } from "react";

// what a form just did, read out once it's there
export function SuccessBox({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div
      role="status"
      aria-label={title}
      className="flex min-w-0 flex-col items-start gap-3 rounded-[var(--radius)] border border-success/40 bg-success-soft p-4 text-success-soft-foreground sm:p-5"
    >
      <h2 className="wg-display text-lg font-bold">{title}</h2>
      {children}
    </div>
  );
}
