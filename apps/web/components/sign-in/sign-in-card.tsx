import type { ReactNode } from "react";
import { ThemeToggle } from "@/components/theme";
import { Wordmark } from "@/components/wordmark";
import type { Mark } from "@/components/wordmark";

// the words at the top of the card; a link page passes them on so it can swap them when the link is bad
export type CardText = { app: string; marks?: Mark[]; title: string; lead: string };

export function SignInCard({
  app,
  marks,
  title,
  lead,
  alert = false,
  children,
}: CardText & {
  // announced as soon as it shows, for a card that replaces another
  alert?: boolean;
  children: ReactNode;
}) {
  return (
    <main id="main" tabIndex={-1} className="flex flex-1 flex-col items-center px-4 py-8 sm:py-16">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <div className="flex items-center justify-between">
          <Wordmark name={app} {...(marks ? { marks } : {})} />
          <ThemeToggle />
        </div>
        <div role={alert ? "alert" : undefined} className="flex flex-col gap-1">
          <h1 className="wg-display text-2xl font-bold text-balance">{title}</h1>
          <p className="text-sm text-pretty text-muted">{lead}</p>
        </div>
        <div className="rounded-[var(--radius)] bg-surface p-5 shadow-sm">{children}</div>
      </div>
    </main>
  );
}
