import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { serverEnv, siteForHost } from "@/lib/server/env";
import { connectingIp, forwardToBackend } from "@/lib/server/forward";
import { contentSecurityPolicy, newNonce, withSecurityHeaders } from "@/lib/server/security";
import { SITE_HEADER } from "@/lib/site";

export const REVALIDATE_PATH = "/_internal/revalidate";

const notFound = () => withSecurityHeaders(new NextResponse(null, { status: 404 }));

// decoded and dot-resolved, so an encoded path can't slip past the checks
function normalisedPath(pathname: string): string | null {
  try {
    return new URL(decodeURIComponent(pathname), "http://x").pathname;
  } catch {
    return null;
  }
}

const isInternalApi = (path: string) => path === "/api/internal" || path.startsWith("/api/internal/");

export async function proxy(request: NextRequest): Promise<Response> {
  const { pathname, search } = request.nextUrl;
  // the backend calls this from inside the network, under whatever host it uses
  if (pathname === REVALIDATE_PATH) return withSecurityHeaders(NextResponse.next());

  const path = normalisedPath(pathname);
  if (path === null || isInternalApi(path)) return notFound();

  const env = serverEnv();
  const site = siteForHost(request.headers.get("host"), env.origins);
  if (!site) return notFound();

  // files in public/assets, the same on every site
  if (path.startsWith("/assets/")) return withSecurityHeaders(NextResponse.next());

  if (path.startsWith("/api/")) {
    const res = await forwardToBackend(request, {
      backendUrl: env.backendUrl,
      apiKey: env.apiKey,
      site,
      clientIp: connectingIp(request.headers),
    });
    return withSecurityHeaders(res);
  }

  const nonce = newNonce();
  const csp = contentSecurityPolicy(nonce, { https: env.origins[site].startsWith("https:") });

  const headers = new Headers();
  for (const [name, value] of request.headers) {
    if (!name.startsWith("x-wg-")) headers.set(name, value);
  }
  headers.set(SITE_HEADER, site);
  // Next reads the nonce for its own scripts from the request's CSP
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);

  const target = new URL(`/${site}${pathname === "/" ? "" : pathname}${search}`, request.url);
  return withSecurityHeaders(NextResponse.rewrite(target, { request: { headers } }), csp);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
