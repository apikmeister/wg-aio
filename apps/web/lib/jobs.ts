import { useState } from "react";
import type { paths } from "@wg/contract/client";

type Ok<T> = T extends { responses: { 200: { content: { "application/json": infer B } } } }
  ? B
  : T extends { responses: { 201: { content: { "application/json": infer B } } } }
    ? B
    : never;

export type CheckInMatch = Ok<paths["/api/admin/checkin/lookup"]["post"]>["bookings"][number];
export type CheckInJob = Ok<paths["/api/admin/jobs/{id}/check-in"]["get"]>;
export type AdminJob = CheckInJob["job"];
export type AgreedWork = AdminJob["agreedWork"];
export type WorkLine = AgreedWork["lines"][number];
export type ClubAgreedWork = Ok<paths["/api/club/jobs/{id}/agreed-work"]["get"]>;
export type ClubJob = Ok<paths["/api/club/jobs/{id}"]["get"]>;
export type JobPhoto = ClubJob["photos"][number];
export type JobStep = ClubJob["step"];

// the steps a Job moves through, as the Customer sees them
export const STEPS = ["checked_in", "in_progress", "qc", "ready", "collected"] as const satisfies JobStep[];

export const POLL_MS = 3000;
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
