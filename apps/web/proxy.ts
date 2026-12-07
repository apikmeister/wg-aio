import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { ACCESS_COOKIE, hasDemoAccess } from "@/lib/server/access";
import { serverEnv, siteForHost } from "@/lib/server/env";
import { CLIENT_IP_HEADER, clientIp, forwardToBackend, problem, withoutVisitorHeaders } from "@/lib/server/forward";
import { contentSecurityPolicy, newNonce, withSecurityHeaders } from "@/lib/server/security";
import { GATE_HEADER, PATH_HEADER, SITE_HEADER } from "@/lib/site";
import type { Site } from "@/lib/site";

const REVALIDATE_PATH = "/_internal/revalidate";

// the check-in scanner's camera; site-wide, as a page keeps its first load's policy
const usesCamera = (site: Site) => site === "admin";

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

// the only pages open before the access cookie: each trades a code for it and redirects
const opensTheGate = (site: Site, path: string) =>
  path === "/enter/hop" || (site === "root" && /^\/enter\/[^/]+$/.test(path));

// where /enter sends a failed code, which has to show the gate even to a visitor who already has access
const GATE_ERRORS = ["wrong-code", "locked", "invalid-token"];
const sentBackFromEnter = (path: string, query: URLSearchParams) =>
  path === "/" && GATE_ERRORS.includes(query.get("error") ?? "");

export async function proxy(request: NextRequest): Promise<Response> {
  const { pathname, search } = request.nextUrl;
  // the backend calls this from inside the network, under whatever host it uses
  if (pathname === REVALIDATE_PATH) return withSecurityHeaders(NextResponse.next());

  const path = normalisedPath(pathname);
  if (path === null || isInternalApi(path)) return notFound();

  const env = serverEnv();
  const site = siteForHost(request.headers.get("host"), env.origins);
  if (!site) return notFound();

  if (path === "/robots.txt") {
    const robots = new Response("User-agent: *\nDisallow: /\n", {
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
    return withSecurityHeaders(robots);
  }

  // files in public/assets, the same on every site
  if (path.startsWith("/assets/")) return withSecurityHeaders(NextResponse.next());

  const ip = clientIp(request.headers, env.trustedProxyHops);
  if (!ip) return withSecurityHeaders(problem(400, "bad-request", "errors.bad-request"));

  if (path.startsWith("/api/")) {
    const res = await forwardToBackend(request, { backendUrl: env.backendUrl, apiKey: env.apiKey, site, clientIp: ip });
    return withSecurityHeaders(res);
  }

  const nonce = newNonce();
  const csp = contentSecurityPolicy(nonce, {
    https: env.origins[site].startsWith("https:"),
    storageOrigin: env.storageOrigin,
  });

  const headers = withoutVisitorHeaders(request.headers);
  headers.set(SITE_HEADER, site);
  headers.set(PATH_HEADER, `${pathname}${search}`);
  headers.set(CLIENT_IP_HEADER, ip);
  // Next reads the nonce for its own scripts from the request's CSP
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", csp);

  if (env.demoMode && !opensTheGate(site, path)) {
    const token = request.cookies.get(ACCESS_COOKIE)?.value;
    if (sentBackFromEnter(path, request.nextUrl.searchParams) || !(await hasDemoAccess(token, { env, site, ip }))) {
      headers.set(GATE_HEADER, "1");
      const gate = new URL(`/gate${search}`, request.url);
      return withSecurityHeaders(NextResponse.rewrite(gate, { request: { headers } }), csp);
    }
  }

  const target = new URL(`/${site}${pathname === "/" ? "" : pathname}${search}`, request.url);
  return withSecurityHeaders(NextResponse.rewrite(target, { request: { headers } }), csp, {
    camera: usesCamera(site),
  });
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
