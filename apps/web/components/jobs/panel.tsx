import { useId } from "react";
import type { ReactNode, Ref } from "react";

const TONE = { plain: "border-border", good: "border-accent", warning: "border-warning", danger: "border-danger" };

// a titled block of a screen; a live one is read out when it changes
export function Panel({
  title,
  body,
  tone = "plain",
  live = true,
  headingRef,
  children,
}: {
  title: string;
  body?: string | undefined;
  tone?: keyof typeof TONE;
  live?: boolean;
  // for a heading that's given focus
  headingRef?: Ref<HTMLHeadingElement>;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      aria-live={live ? "polite" : undefined}
      className={`flex flex-col gap-3 rounded-[var(--radius)] border bg-surface p-5 ${TONE[tone]}`}
    >
      <h2
        id={id}
        ref={headingRef}
        tabIndex={headingRef ? -1 : undefined}
        className="wg-display text-lg font-bold focus:outline-none"
      >
        {title}
      </h2>
      {body && <p className="text-sm text-muted">{body}</p>}
      {children}
    </section>
  );
}
