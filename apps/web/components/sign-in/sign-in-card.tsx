import type { ReactNode } from "react";
import { ThemeToggle } from "@/components/theme";
import { Wordmark } from "@/components/wordmark";

export function SignInCard({
  app,
  title,
  lead,
  children,
}: {
  app: string;
  title: string;
  lead: string;
  children: ReactNode;
}) {
  return (
    <main className="flex flex-1 flex-col items-center px-4 py-8 sm:py-16">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <div className="flex items-center justify-between">
          <Wordmark name={app} />
          <ThemeToggle />
        </div>
        <div className="flex flex-col gap-1">
          <h1 className="wg-display text-2xl font-bold">{title}</h1>
          <p className="text-sm text-muted">{lead}</p>
        </div>
        <div className="rounded-[var(--radius)] bg-surface p-5 shadow-sm">{children}</div>
      </div>
    </main>
  );
}
