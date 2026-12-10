"use client";

import { useEffect, useRef } from "react";

// a card's heading that takes focus, and scrolls into view, once it's the step to do
export function useFocusWhen(on: boolean) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!on || !ref.current) return;
    ref.current.focus({ preventScroll: true });
    ref.current.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, [on]);
  return ref;
}

// the current dot in yellow, the ones before it filled; the names are there for screen readers
export function Stepper({
  label,
  steps,
  current,
  stepOf,
}: {
  label: string;
  steps: string[];
  current: number;
  stepOf: string | null;
}) {
  return (
    <div className="flex flex-col gap-2">
      <ol aria-label={label} className="flex items-center px-1">
        {steps.map((name, i) => (
          <li
            key={name}
            aria-current={i === current ? "step" : undefined}
            className="flex flex-1 items-center last:flex-none"
          >
            <span
              aria-hidden
              className={`size-3.5 shrink-0 rounded-full ${i === current ? "bg-accent ring-4 ring-accent/30" : i < current ? "bg-foreground/70" : "border-2 border-border bg-surface"}`}
            />
            {i < steps.length - 1 && (
              <span aria-hidden className={`h-0.5 flex-1 ${i < current ? "bg-foreground/70" : "bg-border"}`} />
            )}
            <span className="sr-only">{name}</span>
          </li>
        ))}
      </ol>
      {stepOf && <p className="text-sm text-muted">{stepOf}</p>}
    </div>
  );
}
