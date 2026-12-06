import "server-only";
import type { NextRequest } from "next/server";
import { serverApi } from "@/lib/server/api";
import type { Caller } from "@/lib/server/api";
import { serverEnv } from "@/lib/server/env";
import { CLIENT_IP_HEADER } from "@/lib/server/forward";
import { SITE_HEADER, isSite } from "@/lib/site";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const notFound = () => new Response(null, { status: 404 });

// proxy.ts set both headers, after dropping any the visitor sent
function routedFrom(request: NextRequest): Caller | null {
  const env = serverEnv();
  const site = request.headers.get(SITE_HEADER);
  const ip = request.headers.get(CLIENT_IP_HEADER);
  if (!env.demoMode || !isSite(site) || !ip) return null;
  return { env, site, ip };
}

function redirect({ env, site }: Caller, path: string, from?: Response) {
  const headers = new Headers({ location: new URL(path, env.origins[site]).href, "cache-control": "no-store" });
  for (const cookie of from?.headers.getSetCookie() ?? []) headers.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers });
}

export async function enterWithCode(request: NextRequest, code: string) {
  const caller = routedFrom(request);
  if (!caller) return notFound();
  const { response, error } = await serverApi(caller).POST("/api/demo/enter", { body: { code } });
  if (response.status === 204) return redirect(caller, "/demo", response);
  if (response.status === 429) {
    const retry = (error as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds;
    return redirect(caller, `/?error=locked${typeof retry === "number" ? `&retry=${retry}` : ""}`);
  }
  if (response.status === 404) return notFound();
  return redirect(caller, "/?error=wrong-code");
}

export async function redeemHop(request: NextRequest) {
  const caller = routedFrom(request);
  if (!caller) return notFound();
  const token = request.nextUrl.searchParams.get("t") ?? "";
  const persona = request.nextUrl.searchParams.get("persona");
  const { response } = await serverApi(caller).POST("/api/demo/hop/redeem", { body: { token } });
  if (response.status !== 204) return redirect(caller, "/?error=invalid-token");
  if (caller.site === "root") return redirect(caller, "/demo", response);
  const picked = persona && UUID.test(persona) ? `?persona=${persona}` : "";
  return redirect(caller, `/sign-in${picked}`, response);
}
