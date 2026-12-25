import { SEARCH_MAX, SEARCH_MIN } from "@wg/contract/client";
import { STEPS } from "@/lib/job-steps";
import type { JobStep } from "@/lib/jobs";

// what the Jobs list is narrowed to; it lives in the address so Back comes back to it
export type JobFilter = {
  branch?: string | undefined;
  step?: JobStep | undefined;
  from?: string | undefined;
  to?: string | undefined;
  q?: string | undefined;
};

export const FILTER_STEPS = [...STEPS, "cancelled"] as const satisfies readonly JobStep[];

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KEYS = ["branch", "step", "from", "to", "q"] as const;

type Search = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (typeof v === "string" && v !== "" ? v : undefined);

export function jobFilterFrom(search: Search): JobFilter {
  const step = one(search.step);
  const from = one(search.from);
  const to = one(search.to);
  const q = one(search.q)?.trim();
  return {
    branch: one(search.branch),
    step: FILTER_STEPS.find((s) => s === step),
    from: from && DAY.test(from) ? from : undefined,
    to: to && DAY.test(to) ? to : undefined,
    q: q && q.length >= SEARCH_MIN && q.length <= SEARCH_MAX ? q : undefined,
  };
}

// the Jobs list's query key, so the server's first page lands where the browser looks for it
export const jobsPageKey = (branchId: string, { step, from, to, q }: JobFilter) =>
  ["admin", "jobs", branchId, step ?? "all", from ?? "", to ?? "", q ?? ""] as const;

export function jobsHref(filter: JobFilter): string {
  const query = new URLSearchParams();
  for (const k of KEYS) if (filter[k]) query.set(k, filter[k]);
  const s = query.toString();
  return s ? `/jobs?${s}` : "/jobs";
}

// the list a Job was opened from, for its "All Jobs" link; per tab, like Back
const LAST_LIST = "wg.jobs-list";

export function rememberJobsList(filter: JobFilter) {
  try {
    sessionStorage.setItem(LAST_LIST, jobsHref(filter));
  } catch {
    // storage turned off: the link just goes to every Job
  }
}

export function lastJobsList(): string {
  let stored = "";
  try {
    stored = sessionStorage.getItem(LAST_LIST) ?? "";
  } catch {
    // as above
  }
  const query = stored.startsWith("/jobs?") ? stored.slice("/jobs?".length) : "";
  return jobsHref(jobFilterFrom(Object.fromEntries(new URLSearchParams(query))));
}
