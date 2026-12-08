import type { ReactNode } from "react";
import { Skeleton } from "@heroui/react";

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-[var(--radius)] border border-dashed border-border bg-surface p-6">
      <h2 className="wg-display text-lg font-semibold">{title}</h2>
      {body && <p className="max-w-prose text-sm text-muted">{body}</p>}
      {action}
    </div>
  );
}

// a short line saying an action worked
export function Done({ children }: { children: string }) {
  return (
    <p role="status" className="text-sm font-semibold">
      {children}
    </p>
  );
}

// one grey block per card the page will draw, each as tall as its card
// written out in full so Tailwind sees each class
type CardHeight = "h-24" | "h-28" | "h-32" | "h-40" | "h-64";

export function CardsSkeleton({ label, heights }: { label: string; heights: CardHeight[] }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-5">
      {heights.map((h, i) => (
        <Skeleton key={i} className={`${h} w-full rounded-[var(--radius)]`} />
      ))}
    </div>
  );
}

// shaped like a page of rows, never a lone spinner
export function PageSkeleton({ label, rows = 4 }: { label: string; rows?: number }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-4">
      <Skeleton className="h-8 w-48 rounded-[var(--radius)]" />
      <div className="flex flex-col gap-3">
        {Array.from({ length: rows }, (_, i) => (
          <Skeleton key={i} className="h-16 w-full rounded-[var(--radius)]" />
        ))}
      </div>
    </div>
  );
}
