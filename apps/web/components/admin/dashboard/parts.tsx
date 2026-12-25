import { useId } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Card } from "@heroui/react";
import { useTranslations } from "next-intl";

export const NUM_CELL = "text-end tabular-nums whitespace-nowrap";

export function Block({
  title,
  note,
  action,
  children,
}: {
  title: string;
  note?: string | undefined;
  action?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id={id} className="wg-display text-lg font-semibold">
          {title}
        </h2>
        {note && <p className="text-xs text-muted">{note}</p>}
      </div>
      {action}
      {children}
    </section>
  );
}

// one Branch's (or one Company's) figures, named for screen readers
export function Panel({
  name,
  children,
  aside,
  href,
}: {
  name: string;
  children: ReactNode;
  aside?: ReactNode;
  href?: string;
}) {
  const id = useId();
  return (
    <Card
      role="group"
      aria-labelledby={id}
      className="relative min-w-0 gap-3 p-4 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-focus"
    >
      <div className="flex items-start justify-between gap-2">
        <h3 id={id} className="min-w-0 truncate text-sm font-semibold">
          {href ? (
            <Link href={href} className="underline-offset-4 outline-none after:absolute after:inset-0 hover:underline">
              {name}
            </Link>
          ) : (
            name
          )}
        </h3>
        <span className="flex shrink-0 items-center gap-1.5">
          {aside}
          {href && <ChevronRight />}
        </span>
      </div>
      {children}
    </Card>
  );
}

export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="wg-display text-lg font-semibold whitespace-nowrap tabular-nums sm:text-2xl">{value}</dd>
    </div>
  );
}

// as many figures to a line as fit, so a long amount drops to its own line instead of breaking
export function StatList({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <dl className={`grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-4 gap-y-3 ${className}`}>{children}</dl>
  );
}

// "Card" alone reads like the counter's debit and credit cards; at a Branch it's always the online one
export function useMethodName() {
  const t = useTranslations("dashboard.methods");
  return (method: string, noBranch = false) => (method === "card" && !noBranch ? t("cardOnline") : t(method as "card"));
}

function ChevronRight() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden
      className="text-muted"
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

export function MutedText({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted">{children}</p>;
}
