import { createApiClient } from "@wg/contract/client";
import type { components } from "@wg/contract/client";

// same-origin /api calls, which proxy.ts forwards to the backend
export const api = createApiClient({
  baseUrl: "",
  credentials: "same-origin",
  headers: { "X-Requested-With": "wg-web" },
});

// the body of a 2xx, or the problem thrown for TanStack Query to catch
export async function dataOrThrow<R extends { data?: unknown; error?: unknown }>(
  call: Promise<R>,
): Promise<NonNullable<R["data"]>> {
  const { data, error } = await call;
  if (error) throw error;
  return data as NonNullable<R["data"]>;
}

export type ProblemInfo = {
  slug: string;
  attemptsLeft?: number;
  retryAfterSeconds?: number;
  check?: string;
  traceId?: string;
  nextStarts?: string[];
  // with merge-blocked: what stands in the way
  blockers?: components["schemas"]["MergeBlocker"][];
};

function fieldErrors(error: unknown): { path?: unknown; message?: unknown }[] {
  const raw = (error as { errors?: unknown } | null)?.errors;
  return Array.isArray(raw) ? raw.map((e: unknown) => (e ?? {}) as { path?: unknown; message?: unknown }) : [];
}

// the fields a validation problem names, kept to the ones a form knows
export function problemFields<F extends string>(error: unknown, known: readonly F[]): F[] {
  const paths = new Set(fieldErrors(error).map((e) => e.path));
  return known.filter((f) => paths.has(f));
}

// what the server said about one field, e.g. which password rule failed
export function problemFieldMessage(error: unknown, field: string): string | undefined {
  if (problemFields(error, [field]).length === 0) return undefined;
  const message = fieldErrors(error).find((e) => e.path === field)?.message;
  return typeof message === "string" ? message : undefined;
}

// turns a problem+json body (or a thrown fetch) into something the forms can phrase
export function problemInfo(error: unknown): ProblemInfo {
  if (error instanceof TypeError) return { slug: "network" };
  if (typeof error !== "object" || error === null) return { slug: "unknown" };
  const p = error as {
    type?: unknown;
    attemptsLeft?: unknown;
    retryAfterSeconds?: unknown;
    check?: unknown;
    traceId?: unknown;
    nextStarts?: unknown;
    blockers?: unknown;
  };
  const slug = typeof p.type === "string" ? p.type.split("/").pop()! : "unknown";
  return {
    slug,
    ...(typeof p.attemptsLeft === "number" ? { attemptsLeft: p.attemptsLeft } : {}),
    ...(typeof p.retryAfterSeconds === "number" ? { retryAfterSeconds: p.retryAfterSeconds } : {}),
    ...(typeof p.check === "string" ? { check: p.check } : {}),
    ...(typeof p.traceId === "string" ? { traceId: p.traceId } : {}),
    ...(Array.isArray(p.nextStarts)
      ? { nextStarts: p.nextStarts.filter((s): s is string => typeof s === "string") }
      : {}),
    ...(Array.isArray(p.blockers) ? { blockers: p.blockers as NonNullable<ProblemInfo["blockers"]> } : {}),
  };
}
