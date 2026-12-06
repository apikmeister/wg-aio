import { useId } from "react";
import type { ReactNode } from "react";
import { Card } from "@heroui/react";

export function Block({
  title,
  note,
  children,
  className = "",
}: {
  title: string;
  note?: string | undefined;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={`flex min-w-0 flex-col gap-3 ${className}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id={id} className="wg-display text-lg font-semibold">
          {title}
        </h2>
        {note && <p className="text-xs text-muted">{note}</p>}
      </div>
      {children}
    </section>
  );
}

// one Branch's (or one Company's) figures, named for screen readers
export function Panel({ name, children, aside }: { name: string; children: ReactNode; aside?: ReactNode }) {
  const id = useId();
  return (
    <Card role="group" aria-labelledby={id} className="min-w-0 gap-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <h3 id={id} className="min-w-0 truncate text-sm font-semibold">
          {name}
        </h3>
        {aside}
      </div>
      {children}
    </Card>
  );
}

export function Stat({ label, value, hint }: { label: string; value: string; hint?: string | undefined }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="wg-display text-xl font-semibold tabular-nums [overflow-wrap:anywhere] sm:text-2xl">{value}</dd>
      {hint && <dd className="text-xs text-muted tabular-nums">{hint}</dd>}
    </div>
  );
}

export function Quiet({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted">{children}</p>;
}
