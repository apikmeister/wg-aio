import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

export type ProblemSlug =
  "unauthorized" | "forbidden" | "not-found" | "validation" | "bad-request" | "unsupported-media-type" | "internal";

// RFC 9457. `title` is a translation key, the frontend shows the text.
export function problem<S extends ContentfulStatusCode>(
  c: Context,
  status: S,
  slug: ProblemSlug,
  extra: { errors?: { path: string; message: string }[] } = {},
) {
  const traceId: string = c.get("traceId");
  const body = { type: `/problems/${slug}`, title: `errors.${slug}`, status: status as number, traceId, ...extra };
  return c.json(body, status, { "Content-Type": "application/problem+json" });
}
