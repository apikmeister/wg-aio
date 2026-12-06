import { createApiClient } from "@wg/contract/client";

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
};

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
  };
  const slug = typeof p.type === "string" ? p.type.split("/").pop()! : "unknown";
  return {
    slug,
    ...(typeof p.attemptsLeft === "number" ? { attemptsLeft: p.attemptsLeft } : {}),
    ...(typeof p.retryAfterSeconds === "number" ? { retryAfterSeconds: p.retryAfterSeconds } : {}),
    ...(typeof p.check === "string" ? { check: p.check } : {}),
    ...(typeof p.traceId === "string" ? { traceId: p.traceId } : {}),
  };
}
