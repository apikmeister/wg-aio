import { useId } from "react";
import type { ReactNode } from "react";

export function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="wg-display text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

// a radio or checkbox drawn as a tappable card
export const choiceCard =
  "w-full rounded-[var(--radius)] border border-border bg-surface p-3 data-[selected=true]:border-accent";

// the flow's main action, kept above the thumb while the form scrolls
export function BottomBar({ children }: { children: ReactNode }) {
  return (
    <div className="wg-bottom-bar sticky z-10 -mx-4 flex flex-col gap-2 border-t border-separator bg-background/95 px-4 py-3 backdrop-blur">
      {children}
    </div>
  );
}
