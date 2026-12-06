import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createApiClient } from "@wg/contract/client";
import { serverEnv } from "@/lib/server/env";
import { connectingIp } from "@/lib/server/forward";

// server-drawn pages call the backend directly, never through our own /api
async function backendFor(site: "club" | "admin") {
  const env = serverEnv();
  const incoming = await headers();
  const ip = connectingIp(incoming);
  const cookie = incoming.get("cookie");
  return createApiClient({
    baseUrl: env.backendUrl,
    cache: "no-store",
    headers: {
      "x-wg-key": env.apiKey,
      "x-wg-site": site,
      ...(ip ? { "x-wg-client-ip": ip } : {}),
      ...(cookie ? { cookie } : {}),
    },
  });
}

export type Me = NonNullable<Awaited<ReturnType<typeof fetchMe>>>;

// once per request, however many layouts and pages ask
export const fetchMe = cache(async (site: "club" | "admin") => {
  const api = await backendFor(site);
  const { data, response } = site === "club" ? await api.GET("/api/club/auth/me") : await api.GET("/api/admin/auth/me");
  if (data) return data;
  if (response.status === 401) return null;
  throw new Error(`me: backend answered ${response.status}`);
});

export async function requireMe(site: "club" | "admin"): Promise<Me> {
  const me = await fetchMe(site);
  if (!me) redirect("/sign-in");
  return me;
}
