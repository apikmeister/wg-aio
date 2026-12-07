import { createServer } from "node:http";
import type { IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

export type Call = {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingHttpHeaders;
  body: unknown;
};

export type Reply = { status: number; body?: unknown; headers?: Record<string, string | string[]> };
type Handler = Reply | ((call: Call) => Reply | Promise<Reply>);

export const problemBody = (slug: string, status: number, extra: Record<string, unknown> = {}) => ({
  type: `/problems/${slug}`,
  title: `errors.${slug}`,
  status,
  traceId: "trace-0000",
  ...extra,
});

export const problemReply = (slug: string, status: number, extra: Record<string, unknown> = {}): Reply => ({
  status,
  body: problemBody(slug, status, extra),
});

// "GET /api/demo/personas/{id}/latest-code" matches any id
const matches = (route: string, method: string, path: string) => {
  const [m, p] = route.split(" ");
  if (m !== method) return false;
  const pattern = new RegExp(`^${p!.replace(/\{[^}]+\}/g, "[^/]+")}$`);
  return pattern.test(path);
};

// a bucket upload is a form, kept as it came
const parsed = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
};

// a stand-in for apps/api: answers what each test tells it to and keeps every request
export async function startFakeBackend() {
  const routes: [string, Handler][] = [];
  const calls: Call[] = [];

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      const url = new URL(req.url ?? "/", "http://backend");
      const raw = Buffer.concat(chunks).toString("utf8");
      const call: Call = {
        method: req.method ?? "",
        path: url.pathname,
        query: url.searchParams,
        headers: req.headers,
        body: raw ? parsed(raw) : undefined,
      };
      calls.push(call);
      const found = [...routes].reverse().find(([route]) => matches(route, call.method, call.path));
      const handler = found?.[1] ?? problemReply("not-found", 404);
      const reply = typeof handler === "function" ? await handler(call) : handler;
      const type = reply.status >= 400 ? "application/problem+json" : "application/json";
      res.writeHead(reply.status, { ...(reply.body === undefined ? {} : { "content-type": type }), ...reply.headers });
      // a reply that names its own type (an SVG, say) goes out as it is
      const asIs = typeof reply.body === "string" && reply.headers?.["content-type"] !== undefined;
      res.end(reply.body === undefined ? undefined : asIs ? reply.body : JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    on(route: string, handler: Handler) {
      routes.push([route, handler]);
    },
    callsTo(route: string) {
      return calls.filter((c) => matches(route, c.method, c.path));
    },
    reset() {
      routes.length = 0;
      calls.length = 0;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export type FakeBackend = Awaited<ReturnType<typeof startFakeBackend>>;
