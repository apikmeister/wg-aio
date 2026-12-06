import { createServer } from "node:http";
import type { IncomingHttpHeaders, Server } from "node:http";
import type { AddressInfo } from "node:net";

export type Echo = { method: string; url: string; headers: IncomingHttpHeaders; body: string };

// answers every request with what it received, plus two cookies
export async function startEchoServer(): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const echo: Echo = {
        method: req.method ?? "",
        url: req.url ?? "",
        headers: req.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      };
      if (req.url?.startsWith("/api/club/redirect")) {
        res.writeHead(302, { location: "http://elsewhere.example.test/" }).end();
        return;
      }
      const status = req.url?.startsWith("/api/club/auth/me") ? 401 : 200;
      res.writeHead(status, {
        "content-type": status === 200 ? "application/json" : "application/problem+json",
        "set-cookie": [
          "__Host-wg_session=abc123; Path=/; HttpOnly; Secure; SameSite=Lax",
          "__Host-wg_theme=dark; Path=/; Secure; SameSite=Lax",
        ],
      });
      res.end(JSON.stringify(echo));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
