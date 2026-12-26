import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { z } from "zod";
import type { MergeBlocker } from "@wg/contract";

export type ProblemSlug =
  | "unauthorized"
  | "forbidden"
  | "not-found"
  | "validation"
  | "bad-request"
  | "unsupported-media-type"
  | "internal"
  | "sign-in-failed"
  | "wrong-code"
  | "locked"
  | "too-soon"
  | "too-many-requests"
  | "reauth-required"
  | "invalid-token"
  | "weak-password"
  | "wrong-password"
  | "clock-in-past"
  | "seed-check-failed"
  | "already-staff"
  | "unknown-branch"
  | "conflict"
  | "upload-missing"
  | "upload-rejected"
  | "vehicle-held"
  | "already-in-garage"
  | "vehicle-not-addable"
  | "service-not-offered"
  | "add-on-rule"
  | "start-not-offered"
  | "just-taken"
  | "terms-not-accepted"
  | "checkout-expired"
  | "booking-not-confirmed"
  | "not-today"
  | "before-photo-needed"
  | "agreed-work-closed"
  | "agreed-work-not-agreed"
  | "job-closed"
  | "job-changed"
  | "job-not-started"
  | "unknown-photo"
  | "bay-time-clash"
  | "transfer-not-held"
  | "not-a-detailer"
  | "no-film-here"
  | "quotation-expired"
  | "quotation-closed"
  | "request-closed"
  | "job-not-in-progress"
  | "bay-unsuitable"
  | "booking-not-movable"
  | "not-a-no-show"
  | "walk-in-not-waiting"
  | "queue-order"
  | "no-bay-free"
  | "no-bay-before-closing"
  | "after-photo-needed"
  | "job-not-ready"
  | "points-steps"
  | "points-debt"
  | "not-enough-points"
  | "points-over-bill"
  | "voucher-not-usable"
  | "voucher-already-used"
  | "nothing-due"
  | "payments-mismatch"
  | "not-fully-paid"
  | "payment-not-voidable"
  | "voucher-not-cancellable"
  | "job-collected"
  | "wrong-pin"
  | "pin-locked"
  | "approver-not-allowed"
  | "past-cutoff"
  | "booking-not-held"
  | "customer-exists"
  | "plate-taken"
  | "listing-sold"
  | "listing-not-available"
  | "invalid-phone"
  | "enquiry-closed"
  | "enquiry-open"
  | "points-over-cap"
  | "unknown-rate"
  | "not-refundable"
  | "refund-open"
  | "refund-over-paid"
  | "already-merged"
  | "merge-blocked"
  | "not-rolled-up"
  | "current-password-required"
  | "same-phone"
  | "phone-taken"
  | "unknown-service"
  | "unknown-reward"
  | "unknown-bay"
  | "bay-code-taken"
  | "bay-in-use"
  | "service-in-use"
  | "already-closed"
  | "past-date"
  | "reward-issued"
  | "unknown-company";

type Extra = {
  errors?: { path: string; message: string }[];
  attemptsLeft?: number;
  retryAfterSeconds?: number;
  check?: string;
  nextStarts?: string[];
  clash?: { bookingId: string | null; jobId: string | null };
  refusal?: "other-branch" | "own-customer";
  blockers?: z.infer<typeof MergeBlocker>[];
};

// RFC 9457. `title` is a translation key, the frontend shows the text.
export function problem<S extends ContentfulStatusCode>(c: Context, status: S, slug: ProblemSlug, extra: Extra = {}) {
  const traceId: string = c.get("traceId");
  const body = { type: `/problems/${slug}`, title: `errors.${slug}`, status: status as number, traceId, ...extra };
  const headers: Record<string, string> = { "Content-Type": "application/problem+json" };
  if (extra.retryAfterSeconds !== undefined) headers["Retry-After"] = String(extra.retryAfterSeconds);
  return c.json(body, status, headers);
}
