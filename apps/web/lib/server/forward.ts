import { isIP } from "node:net";
import type { Site } from "@/lib/site";

const STRIPPED_PREFIXES = ["x-wg-", "x-forwarded-", "x-middleware-", "x-nextjs-"];
const STRIPPED = new Set([
  "forwarded",
  "x-real-ip",
  "host",
  "connection",
  "keep-alive",
  "proxy-connection",
  "proxy-authorization",
  "transfer-encoding",
  "te",
  "trailer",
  "upgrade",
  "content-length",
  // fetch would decompress and leave a stale Content-Encoding, so ask for plain bytes
  "accept-encoding",
]);
const STRIPPED_FROM_RESPONSE = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-encoding",
  "content-length",
]);

// the nearest proxy appends the address it saw, anything to its left came from the visitor
export function connectingIp(headers: Headers): string | undefined {
  const last = headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  return last && isIP(last) ? last : undefined;
}

export type ForwardTo = { backendUrl: string; apiKey: string; site: Site; clientIp: string | undefined };

export async function forwardToBackend(request: Request, to: ForwardTo): Promise<Response> {
  const headers = new Headers();
  for (const [name, value] of request.headers) {
    if (STRIPPED.has(name) || STRIPPED_PREFIXES.some((p) => name.startsWith(p))) continue;
    headers.set(name, value);
  }
  headers.set("x-wg-key", to.apiKey);
  headers.set("x-wg-site", to.site);
  if (to.clientIp) headers.set("x-wg-client-ip", to.clientIp);

  const url = new URL(request.url);
  // concatenated, never resolved, so the path can't point the call at another host
  const target = `${to.backendUrl}${url.pathname}${url.search}`;
  const hasBody = request.method !== "GET" && request.method !== "HEAD";

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      redirect: "manual",
      ...(hasBody ? { body: request.body, duplex: "half" } : {}),
    } as RequestInit);
  } catch {
    return badGateway();
  }

  const out = new Headers();
  for (const [name, value] of upstream.headers) {
    if (name === "set-cookie" || STRIPPED_FROM_RESPONSE.has(name)) continue;
    out.set(name, value);
  }
  for (const cookie of upstream.headers.getSetCookie()) out.append("set-cookie", cookie);
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: out });
}

function badGateway() {
  const body = { type: "bad-gateway", title: "errors.badGateway", status: 502, traceId: crypto.randomUUID() };
  return new Response(JSON.stringify(body), {
    status: 502,
    headers: { "content-type": "application/problem+json" },
  });
}
