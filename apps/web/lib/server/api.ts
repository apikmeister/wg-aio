import "server-only";
import { createApiClient } from "@wg/contract/client";
import type { ServerEnv } from "@/lib/server/env";
import { BACKEND_TIMEOUT_MS, CLIENT_IP_HEADER } from "@/lib/server/forward";
import type { Site } from "@/lib/site";

export type Caller = { env: ServerEnv; site: Site; ip: string };

// a call to the backend on a visitor's behalf, never through our own /api
export function serverApi({ env, site, ip }: Caller, cookie?: string | null) {
  return createApiClient({
    baseUrl: env.backendUrl,
    cache: "no-store",
    // a hung backend fails the page instead of holding it open
    fetch: (request: Request) => fetch(request, { signal: AbortSignal.timeout(BACKEND_TIMEOUT_MS) }),
    headers: {
      "x-wg-key": env.apiKey,
      "x-wg-site": site,
      [CLIENT_IP_HEADER]: ip,
      origin: env.origins[site],
      "x-requested-with": "wg-web",
      ...(cookie ? { cookie } : {}),
    },
  });
}
