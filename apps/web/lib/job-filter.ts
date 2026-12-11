import { STEPS } from "@/lib/jobs";
import type { JobStep } from "@/lib/jobs";

// what the Jobs list is narrowed to; it lives in the address so Back comes back to it
export type JobFilter = {
  branch?: string | undefined;
  step?: JobStep | undefined;
  from?: string | undefined;
  to?: string | undefined;
};

export const FILTER_STEPS: readonly JobStep[] = [...STEPS, "cancelled"];

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KEYS = ["branch", "step", "from", "to"] as const;

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" && v !== "" ? v : undefined);

export function jobFilterFrom(search: Search): JobFilter {
  const step = one(search.step);
  const from = one(search.from);
  const to = one(search.to);
  return {
    branch: one(search.branch),
    step: FILTER_STEPS.find((s) => s === step),
    from: from && DAY.test(from) ? from : undefined,
    to: to && DAY.test(to) ? to : undefined,
  };
}

export function jobsHref(filter: JobFilter): string {
  const query = new URLSearchParams();
  for (const k of KEYS) if (filter[k]) query.set(k, filter[k]);
  const s = query.toString();
  return s ? `/jobs?${s}` : "/jobs";
}
