import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { vi } from "vitest";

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
        res.statusCode = status;
        res.end();
      })();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    calls,
    // reads the public site as each refresh arrives, as apps/web would on its next render
    lookDuring: async <T>(read: () => Promise<unknown>, change: () => T): Promise<Awaited<T>> => {
      look = read;
      try {
        return await change();
      } finally {
        look = undefined;
      }
    },
    // keeps the app's error log quiet
    failing: async <T>(work: () => T, code = 500): Promise<{ result: Awaited<T>; logged: unknown[][] }> => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      status = code;
      try {
        const result = await work();
        return { result, logged: [...logged.mock.calls] as unknown[][] };
      } finally {
        status = 200;
        logged.mockRestore();
      }
    },
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
