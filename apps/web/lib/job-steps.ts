import type { JobStep } from "@/lib/jobs";

// the steps a Job moves through, as the Customer sees them
export const STEPS = ["checked_in", "in_progress", "qc", "ready", "collected"] as const satisfies JobStep[];
