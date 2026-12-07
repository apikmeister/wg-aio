import { useId } from "react";
import type { ReactNode } from "react";

const TONE = { plain: "border-border", good: "border-accent", warning: "border-warning", danger: "border-danger" };

// a titled block of a Job's screen; a live one is read out when it changes
export function Panel({
  title,
  body,
  tone = "plain",
  live = true,
  children,
}: {
  title: string;
  body?: string | undefined;
  tone?: keyof typeof TONE;
  live?: boolean;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      aria-live={live ? "polite" : undefined}
      className={`flex flex-col gap-3 rounded-[var(--radius)] border bg-surface p-5 ${TONE[tone]}`}
    >
      <h2 id={id} className="wg-display text-lg font-bold">
        {title}
      </h2>
      {body && <p className="text-sm text-muted">{body}</p>}
      {children}
    </section>
  );
}
