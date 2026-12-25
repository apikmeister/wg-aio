import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { vi } from "vitest";
import { createCacheRefresher } from "../src/cache.js";

export type Refresh = {
  method: string | undefined;
  path: string | undefined;
  authorization: string | undefined;
  body: unknown;
  seen?: unknown;
};

// stands in for apps/web's revalidate hook and records what it was sent
export async function startFakeWeb() {
  const calls: Refresh[] = [];
  let status = 200;
  let look: (() => Promise<unknown>) | undefined;
  let held: Promise<void> | undefined;
  const inFlight = new Set<Promise<void>>();
  // writes don't wait for their refresh, so a test waits for it before reading calls
  const settled = async () => {
    while (inFlight.size) await Promise.all(inFlight);
    return calls;
  };
  const track = (refresh: Promise<void>) => {
    inFlight.add(refresh);
    void refresh.finally(() => inFlight.delete(refresh));
    return refresh;
  };
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString()));
    req.on("end", () => {
      void (async () => {
        const seen = look ? await look() : undefined;
        calls.push({
          method: req.method,
          path: req.url,
          authorization: req.headers.authorization,
          body: JSON.parse(body),
          ...(look ? { seen } : {}),
        });
        await held;
        res.statusCode = status;
        res.end();
      })();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    calls,
    settled,
    refresher: (key: string) => {
      const real = createCacheRefresher({ webUrl: url, key });
      return {
        refreshAll: () => track(real.refreshAll()),
        refresh: (...args: Parameters<typeof real.refresh>) => track(real.refresh(...args)),
      };
    },
    // reads the public site as each refresh arrives, as apps/web would on its next render
    lookDuring: async <T>(read: () => Promise<unknown>, change: () => T): Promise<Awaited<T>> => {
      look = read;
      try {
        return await change();
      } finally {
        await settled();
        look = undefined;
      }
    },
    // takes each refresh but doesn't answer it until the work is done
    stalled: async <T>(work: () => T): Promise<Awaited<T>> => {
      let release = () => {};
      held = new Promise((resolve) => (release = resolve));
      try {
        return await work();
      } finally {
        release();
        held = undefined;
        await settled();
      }
    },
    // keeps the app's error log quiet
    failing: async <T>(work: () => T, code = 500): Promise<{ result: Awaited<T>; logged: unknown[][] }> => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      status = code;
      try {
        const result = await work();
        await settled();
        return { result, logged: [...logged.mock.calls] as unknown[][] };
      } finally {
        status = 200;
        logged.mockRestore();
      }
    },
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
