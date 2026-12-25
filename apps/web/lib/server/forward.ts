import { isIP } from "node:net";
import type { Site } from "@/lib/site";

export const CLIENT_IP_HEADER = "x-wg-client-ip";

const VISITOR_PREFIXES = ["x-wg-", "x-forwarded-", "x-middleware-"];
const VISITOR_HEADERS = new Set(["forwarded", "x-real-ip"]);
const NOT_FOR_BACKEND = new Set([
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

// headers a visitor could send to pass as us, Next or a proxy
export function withoutVisitorHeaders(incoming: Headers, alsoDrop: (name: string) => boolean = () => false): Headers {
  const headers = new Headers();
  for (const [name, value] of incoming) {
    if (VISITOR_HEADERS.has(name) || VISITOR_PREFIXES.some((p) => name.startsWith(p)) || alsoDrop(name)) continue;
    headers.set(name, value);
  }
  return headers;
}

// pages keep x-nextjs-*, which Next's own router sends to itself
const notForBackend = (name: string) => NOT_FOR_BACKEND.has(name) || name.startsWith("x-nextjs-");

// each trusted proxy appends the address it saw, so anything further left came from the visitor
export function clientIp(headers: Headers, hops: number): string | null {
  const entries = headers.get("x-forwarded-for")?.split(",") ?? [];
  if (entries.length < hops) return null;
  return bareIp(entries[entries.length - hops]!.trim());
}

function bareIp(value: string): string | null {
  if (isIP(value)) return value;
  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(value)?.[1];
  if (bracketed) return isIP(bracketed) === 6 ? bracketed : null;
  const withPort = /^([\d.]+):\d{1,5}$/.exec(value)?.[1];
  if (withPort) return isIP(withPort) === 4 ? withPort : null;
  return null;
}

export type ForwardTo = { backendUrl: string; apiKey: string; site: Site; clientIp: string };

export const BACKEND_TIMEOUT_MS = 10_000;
// these do real work before answering; a demo reset reseeds the whole database
const SLOW_ROUTES: [RegExp, number][] = [
  [/^\/api\/demo\/(reset|clock)$/, 90_000],
  [/^\/api\/(admin|club)\/uploads\/[^/]+\/complete$/, 30_000],
  [/^\/api\/admin\/reports\//, 30_000],
];

export const timeoutFor = (path: string) => SLOW_ROUTES.find(([route]) => route.test(path))?.[1] ?? BACKEND_TIMEOUT_MS;

export async function forwardToBackend(request: Request, to: ForwardTo): Promise<Response> {
  const headers = withoutVisitorHeaders(request.headers, notForBackend);
  headers.set("x-wg-key", to.apiKey);
  headers.set("x-wg-site", to.site);
  headers.set(CLIENT_IP_HEADER, to.clientIp);

  const url = new URL(request.url);
  // concatenated, never resolved, so the path can't point the call at another host
  const target = `${to.backendUrl}${url.pathname}${url.search}`;
  const hasBody = request.method !== "GET" && request.method !== "HEAD";

  // only until the answer starts, so a photo going out to a slow phone isn't cut off
  const abort = new AbortController();
  const timer = setTimeout(
    () => abort.abort(new DOMException("backend too slow", "TimeoutError")),
    timeoutFor(url.pathname),
  );
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      redirect: "manual",
      signal: abort.signal,
      ...(hasBody ? { body: request.body, duplex: "half" } : {}),
    } as RequestInit);
  } catch {
    if (abort.signal.aborted) return problem(504, "gateway-timeout", "errors.gatewayTimeout");
    return problem(502, "bad-gateway", "errors.badGateway");
  } finally {
    clearTimeout(timer);
  }

  const out = new Headers();
  for (const [name, value] of upstream.headers) {
    if (name === "set-cookie" || STRIPPED_FROM_RESPONSE.has(name)) continue;
    out.set(name, value);
  }
  for (const cookie of upstream.headers.getSetCookie()) out.append("set-cookie", cookie);
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: out });
}

export function problem(status: number, type: string, title: string) {
  const body = { type, title, status, traceId: crypto.randomUUID() };
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/problem+json" },
  });
}
