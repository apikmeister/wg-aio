import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export type Refresh = {
  method: string | undefined;
  path: string | undefined;
  authorization: string | undefined;
  body: unknown;
};

// stands in for apps/web's revalidate hook and records what it was sent
export async function startFakeWeb() {
  const calls: Refresh[] = [];
  let status = 200;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString()));
    req.on("end", () => {
      calls.push({
        method: req.method,
        path: req.url,
        authorization: req.headers.authorization,
        body: JSON.parse(body),
      });
      res.statusCode = status;
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    calls,
    answerWith: (code: number) => {
      status = code;
    },
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
