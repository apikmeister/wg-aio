import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createApiClient } from "@wg/contract/client";
import { serverEnv } from "@/lib/server/env";
import { CLIENT_IP_HEADER } from "@/lib/server/forward";
import { AUTH_ROUTES } from "@/lib/site";
import type { SignedInSite } from "@/lib/site";

// server-drawn pages call the backend directly, never through our own /api
async function backendFor(site: SignedInSite) {
  const env = serverEnv();
  const incoming = await headers();
  const ip = incoming.get(CLIENT_IP_HEADER);
  if (!ip) throw new Error("page request without a client IP");
  const cookie = incoming.get("cookie");
  return createApiClient({
    baseUrl: env.backendUrl,
    cache: "no-store",
    headers: {
      "x-wg-key": env.apiKey,
      "x-wg-site": site,
      [CLIENT_IP_HEADER]: ip,
      ...(cookie ? { cookie } : {}),
    },
  });
}

type Me = NonNullable<Awaited<ReturnType<typeof fetchMe>>>;

// once per request, however many layouts and pages ask
export const fetchMe = cache(async (site: SignedInSite) => {
  const api = await backendFor(site);
  const { data, response } = await api.GET(AUTH_ROUTES[site].me);
  if (data) return data;
  if (response.status === 401) return null;
  throw new Error(`me: backend answered ${response.status}`);
});

export async function requireMe(site: SignedInSite): Promise<Me> {
  const me = await fetchMe(site);
  if (!me) redirect("/sign-in");
  return me;
}
