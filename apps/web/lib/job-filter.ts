import type { JobStep } from "@/lib/jobs";

// what the Jobs list is narrowed to; it lives in the address so Back comes back to it
export type JobFilter = {
  branch?: string | undefined;
  step?: JobStep | undefined;
  from?: string | undefined;
  to?: string | undefined;
};

// spelled out here, not taken from lib/jobs, so the server page can read them
export const FILTER_STEPS = [
  "checked_in",
  "in_progress",
  "qc",
  "ready",
  "collected",
  "cancelled",
] as const satisfies readonly JobStep[];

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
