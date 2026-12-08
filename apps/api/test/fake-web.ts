import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export type Refresh = {
  method: string | undefined;
  path: string | undefined;
  authorization: string | undefined;
  body: unknown;
  // what the look-up set with lookWhileRefreshing saw as the refresh arrived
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
    answerWith: (code: number) => {
      status = code;
    },
    // reads what the public site would get back while a refresh is under way, as apps/web would
    lookWhileRefreshing: (fn: (() => Promise<unknown>) | undefined) => {
      look = fn;
    },
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
