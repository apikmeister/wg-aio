import { useState } from "react";
import { localName } from "@/lib/club";
import type { Json } from "@/lib/club";

export type CheckInMatch = Json<"/api/admin/checkin/lookup", "post">["bookings"][number];
export type CheckInJob = Json<"/api/admin/jobs/{id}/check-in", "get">;
export type AdminJob = CheckInJob["job"];
export type AgreedWork = AdminJob["agreedWork"];
export type WorkLine = AgreedWork["lines"][number];
export type ClubAgreedWork = Json<"/api/club/jobs/{id}/agreed-work", "get">;
export type ClubJob = Json<"/api/club/jobs/{id}", "get">;
export type JobPhoto = ClubJob["photos"][number];
export type JobStep = ClubJob["step"];
export type DetailerJob = Json<"/api/admin/my-jobs/{id}", "get">;

// the dots on the Detailer's view; Agreed Work sits between check-in and the work starting
export const DETAILER_STEPS = ["check_in", "agreed_work", "in_progress", "qc", "ready", "collected"] as const;
export type DetailerStep = (typeof DETAILER_STEPS)[number] | "cancelled";

export const detailerStep = ({ step, agreedWork }: Pick<DetailerJob, "step" | "agreedWork">): DetailerStep => {
  if (step !== "checked_in") return step;
  return agreedWork.status === "agreed" ? "agreed_work" : "check_in";
};

// the steps a Job moves through, as the Customer sees them
export const STEPS = ["checked_in", "in_progress", "qc", "ready", "collected"] as const satisfies JobStep[];

export const POLL_MS = 3000;

// a quoted or other-work line has no Service name, only its description
export const lineName = (line: WorkLine, locale: string) =>
  line.name ? localName(line.name, locale) : (line.customDescription ?? "");

// agreed with no approval recorded means the total didn't go up
export const approvalOf = (work: Pick<AgreedWork, "approval">) => work.approval ?? "price_down";
// links last 5 minutes, so swap one once it's 4 minutes behind the fresh one
const RENEW_AFTER_MS = 4 * 60_000;

// every read hands out fresh links; keep each photo's first one so the images don't reload every poll
export function useSteadyLinks(photos: JobPhoto[]): JobPhoto[] {
  const [kept] = useState(() => new Map<string, JobPhoto>());
  return photos.map((p) => {
    const old = kept.get(p.id);
    if (old && Date.parse(p.expiresAt) - Date.parse(old.expiresAt) < RENEW_AFTER_MS) return old;
    kept.set(p.id, p);
    return p;
  });
}
