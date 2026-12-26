import type { ReactNode } from "react";
import { CompanyMark } from "@/components/wordmark";
import type { Mark } from "@/components/wordmark";

export type LaneEnd = { mark: Mark; title: ReactNode; body: ReactNode };

// Points earned at one Company, on their way to being spent at the other
export function PointsLane({ from, points, to }: { from: LaneEnd; points: string; to: LaneEnd }) {
  return (
    <li className="grid gap-3 py-5 md:grid-cols-[1fr_10rem_1fr] md:items-center md:gap-8 md:py-6">
      <End {...from} />
      <p className="flex items-center gap-3 md:flex-col md:gap-1">
        <span className="flex w-11 shrink-0 justify-center md:hidden">
          <Arrow viewBox="0 0 12 28" d="M6 1v26M1 22l5 5 5-5" className="h-7 w-3" />
        </span>
        <span className="wg-display text-xl font-semibold whitespace-nowrap tabular-nums md:text-2xl">{points}</span>
        <Arrow viewBox="0 0 120 12" d="M1 6h117M113 1l5 5-5 5" className="hidden h-3 w-30 md:block" />
      </p>
      <End {...to} />
    </li>
  );
}

function End({ mark, title, body }: LaneEnd) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <CompanyMark mark={mark} />
      <div className="min-w-0">
        <p className="font-semibold text-pretty">{title}</p>
        <p className="text-sm text-pretty text-muted">{body}</p>
      </div>
    </div>
  );
}

function Arrow({ viewBox, d, className }: { viewBox: string; d: string; className: string }) {
  return (
    <svg
      viewBox={viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={`shrink-0 text-muted ${className}`}
    >
      <path d={d} />
    </svg>
  );
}
