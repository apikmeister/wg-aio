import { createApiClient } from "@wg/contract/client";

// same-origin /api calls, which proxy.ts forwards to the backend
export const api = createApiClient({
  baseUrl: "",
  credentials: "same-origin",
  headers: { "X-Requested-With": "wg-web" },
});

export type ProblemInfo = { slug: string; attemptsLeft?: number; retryAfterSeconds?: number };

// turns a problem+json body (or a thrown fetch) into something the forms can phrase
export function problemInfo(error: unknown): ProblemInfo {
  if (error instanceof TypeError) return { slug: "network" };
  if (typeof error !== "object" || error === null) return { slug: "unknown" };
  const p = error as { type?: unknown; attemptsLeft?: unknown; retryAfterSeconds?: unknown };
  const slug = typeof p.type === "string" ? p.type.split("/").pop()! : "unknown";
  return {
    slug,
    ...(typeof p.attemptsLeft === "number" ? { attemptsLeft: p.attemptsLeft } : {}),
    ...(typeof p.retryAfterSeconds === "number" ? { retryAfterSeconds: p.retryAfterSeconds } : {}),
  };
}
