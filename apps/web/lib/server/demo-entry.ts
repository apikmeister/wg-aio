import "server-only";
import type { NextRequest } from "next/server";
import { serverApi } from "@/lib/server/api";
import { serverEnv } from "@/lib/server/env";
import type { ServerEnv } from "@/lib/server/env";
import { CLIENT_IP_HEADER } from "@/lib/server/forward";
import { SITES, SITE_HEADER } from "@/lib/site";
import type { Site } from "@/lib/site";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const notFound = () => new Response(null, { status: 404 });

// proxy.ts set both headers, after dropping any the visitor sent
function routedFrom(request: NextRequest): { env: ServerEnv; site: Site; ip: string } | null {
  const env = serverEnv();
  const site = request.headers.get(SITE_HEADER) as Site;
  const ip = request.headers.get(CLIENT_IP_HEADER);
  if (!env.demoMode || !SITES.includes(site) || !ip) return null;
  return { env, site, ip };
}

function redirect(env: ServerEnv, site: Site, path: string, from?: Response) {
  const headers = new Headers({ location: new URL(path, env.origins[site]).href, "cache-control": "no-store" });
  for (const cookie of from?.headers.getSetCookie() ?? []) headers.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers });
}

export async function enterWithCode(request: NextRequest, code: string) {
  const routed = routedFrom(request);
  if (!routed) return notFound();
  const { env, site, ip } = routed;
  const { response, error } = await serverApi(env, site, ip).POST("/api/demo/enter", { body: { code } });
  if (response.status === 204) return redirect(env, site, "/demo", response);
  if (response.status === 429) {
    const retry = (error as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds;
    return redirect(env, site, `/?error=locked${typeof retry === "number" ? `&retry=${retry}` : ""}`);
  }
  if (response.status === 404) return notFound();
  return redirect(env, site, "/?error=wrong-code");
}

export async function redeemHop(request: NextRequest) {
  const routed = routedFrom(request);
  if (!routed) return notFound();
  const { env, site, ip } = routed;
  const token = request.nextUrl.searchParams.get("t") ?? "";
  const persona = request.nextUrl.searchParams.get("persona");
  const { response } = await serverApi(env, site, ip).POST("/api/demo/hop/redeem", { body: { token } });
  if (response.status !== 204) return redirect(env, site, "/?error=invalid-token");
  if (site === "root") return redirect(env, site, "/demo", response);
  const picked = persona && UUID.test(persona) ? `?persona=${persona}` : "";
  return redirect(env, site, `/sign-in${picked}`, response);
}
