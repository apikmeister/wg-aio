import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { serverApi } from "@/lib/server/api";
import { serverEnv } from "@/lib/server/env";
import { CLIENT_IP_HEADER } from "@/lib/server/forward";
import { onGate } from "@/lib/server/request";
import { signInPath } from "@/lib/return-to";
import { AUTH_ROUTES, PATH_HEADER, isSignedInSite } from "@/lib/site";
import type { SignedInSite } from "@/lib/site";

// server-drawn pages call the backend directly, never through our own /api
async function backendFor(site: SignedInSite) {
  const incoming = await headers();
  const ip = incoming.get(CLIENT_IP_HEADER);
  if (!ip) throw new Error("page request without a client IP");
  return serverApi({ env: serverEnv(), site, ip }, incoming.get("cookie"));
}

const SESSION_COOKIE = "__Host-wg_session";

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
  // back to the same page and query once signed in, e.g. a Booking hand-off from the public site
  if (!me) redirect(signInPath((await headers()).get(PATH_HEADER)));
  return me;
}

// whoever this request's session belongs to, without redirecting when nobody is signed in
export async function currentMe(site: string | null): Promise<Me | null> {
  if (!isSignedInSite(site) || !(await cookies()).has(SESSION_COOKIE)) return null;
  if (await onGate()) return null;
  return fetchMe(site).catch(() => null);
}
