import type { ReactNode } from "react";

const TONE = { plain: "border-border", good: "border-accent", danger: "border-danger" };

// where a Job stands and what happens next; read out when it changes
export function Panel({
  title,
  body,
  tone = "plain",
  children,
}: {
  title: string;
  body?: string | undefined;
  tone?: keyof typeof TONE;
  children?: ReactNode;
}) {
  return (
    <section
      aria-live="polite"
      className={`flex flex-col gap-3 rounded-[var(--radius)] border bg-surface p-5 ${TONE[tone]}`}
    >
      <h2 className="wg-display text-lg font-bold">{title}</h2>
      {body && <p className="text-sm text-muted">{body}</p>}
      {children}
    </section>
  );
}
