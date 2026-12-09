import { createApiClient } from "@wg/contract/client";

export { problemFieldMessage, problemFields, problemInfo } from "@/lib/api/problem";
export type { ProblemInfo } from "@/lib/api/problem";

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
