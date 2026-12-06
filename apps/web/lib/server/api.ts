import "server-only";
import { createApiClient } from "@wg/contract/client";
import type { ServerEnv } from "@/lib/server/env";
import { CLIENT_IP_HEADER } from "@/lib/server/forward";
import type { Site } from "@/lib/site";

// a call to the backend on a visitor's behalf, never through our own /api
export function serverApi(env: ServerEnv, site: Site, clientIp: string, cookie?: string | null) {
  return createApiClient({
    baseUrl: env.backendUrl,
    cache: "no-store",
    headers: {
      "x-wg-key": env.apiKey,
      "x-wg-site": site,
      [CLIENT_IP_HEADER]: clientIp,
      origin: env.origins[site],
      "x-requested-with": "wg-web",
      ...(cookie ? { cookie } : {}),
    },
  });
}
