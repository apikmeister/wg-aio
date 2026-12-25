import type { ReactNode } from "react";

// a missing page inside the site it was asked on: what happened, then ways on
export function NotFoundPage({ title, body, children }: { title: string; body: string; children: ReactNode }) {
  return (
    <section className="flex flex-col items-start gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="wg-display text-3xl font-semibold text-balance">{title}</h1>
        <p className="max-w-prose text-pretty text-muted">{body}</p>
      </div>
      {children}
    </section>
  );
}
