import { createServer } from "node:http";
import type { ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { timeoutFor } from "@/lib/server/forward";
import { proxy } from "@/proxy";
import type { Echo } from "./support/echo-server";
import { startEchoServer } from "./support/echo-server";
import { API_KEY, setTestEnv } from "./support/env";
import { fakeRequest } from "./support/request";

let backend: Awaited<ReturnType<typeof startEchoServer>>;
beforeAll(async () => {
  backend = await startEchoServer();
});
afterAll(() => backend.close());
beforeEach(() => setTestEnv({ BACKEND_URL: backend.url }));

type Init = Parameters<typeof fakeRequest>[1];

async function forwarded(url: string, init?: Init) {
  const res = await proxy(fakeRequest(url, init));
  return { res, echo: (await res.json()) as Echo };
}

const visitorHeaders = {
  "x-wg-key": "guessed-key-guessed-key-guessed-key-gues",
  "X-WG-Site": "admin",
  "x-wg-client-ip": "198.51.100.7",
  "x-wg-anything": "nope",
  "x-forwarded-for": "198.51.100.66, 203.0.113.9",
  "x-forwarded-host": "admin.localhost:3000",
  "x-forwarded-proto": "https",
  "X-Forwarded-Whatever": "nope",
  forwarded: "for=198.51.100.66",
  "x-real-ip": "198.51.100.66",
  "x-middleware-subrequest": "proxy",
  "x-nextjs-data": "1",
};

describe("the /api forwarder", () => {
  it("never passes on a visitor's X-WG-Key, only ours", async () => {
    const { echo } = await forwarded("http://club.localhost:3000/api/club/auth/otp", {
      method: "POST",
      headers: visitorHeaders,
      body: "{}",
    });
    expect(echo.headers["x-wg-key"]).toBe(API_KEY);
  });

  it("strips every visitor x-wg-*, x-forwarded-*, x-middleware-* and x-nextjs-* header", async () => {
    const { echo } = await forwarded("http://club.localhost:3000/api/club/auth/otp", {
      method: "POST",
      headers: visitorHeaders,
      body: "{}",
    });
    const names = Object.keys(echo.headers);
    expect(names.filter((n) => n.startsWith("x-forwarded-"))).toEqual([]);
    expect(names).not.toContain("forwarded");
    expect(names).not.toContain("x-real-ip");
    expect(names.filter((n) => n.startsWith("x-middleware-") || n.startsWith("x-nextjs-"))).toEqual([]);
    expect(names).not.toContain("x-wg-anything");
    expect(names.filter((n) => n.startsWith("x-wg-")).sort()).toEqual(["x-wg-client-ip", "x-wg-key", "x-wg-site"]);
  });

  it("adds the site from the host it received and the connecting IP", async () => {
    const { echo } = await forwarded("http://club.localhost:3000/api/club/auth/otp", {
      method: "POST",
      headers: visitorHeaders,
      body: "{}",
    });
    expect(echo.headers["x-wg-site"]).toBe("club");
    expect(echo.headers["x-wg-client-ip"]).toBe("203.0.113.9");
  });

  for (const [host, site] of [
    ["localhost:3000", "root"],
    ["club.localhost:3000", "club"],
    ["admin.localhost:3000", "admin"],
  ] as const) {
    it(`labels a call from ${host} as ${site}`, async () => {
      const { echo } = await forwarded(`http://${host}/api/public/clock`);
      expect(echo.headers["x-wg-site"]).toBe(site);
    });
  }

  it("passes the method, path, query, body, cookie and origin through", async () => {
    const { echo } = await forwarded("http://admin.localhost:3000/api/admin/auth/sign-in?x=1&y=%20z", {
      method: "POST",
      headers: {
        cookie: "__Host-wg_session=s1",
        origin: "http://admin.localhost:3000",
        "x-requested-with": "wg-web",
        "content-type": "application/json",
      },
      body: JSON.stringify({ identifier: "owner@example.test", password: "pw" }),
    });
    expect(echo.method).toBe("POST");
    expect(echo.url).toBe("/api/admin/auth/sign-in?x=1&y=%20z");
    expect(JSON.parse(echo.body)).toEqual({ identifier: "owner@example.test", password: "pw" });
    expect(echo.headers.cookie).toBe("__Host-wg_session=s1");
    expect(echo.headers.origin).toBe("http://admin.localhost:3000");
    expect(echo.headers["x-requested-with"]).toBe("wg-web");
    expect(echo.headers["content-type"]).toBe("application/json");
    expect(echo.headers.host).toBe(new URL(backend.url).host);
  });

  it("passes every Set-Cookie back unchanged", async () => {
    const { res } = await forwarded("http://club.localhost:3000/api/club/auth/verify", { method: "POST", body: "{}" });
    expect(res.headers.getSetCookie()).toEqual([
      "__Host-wg_session=abc123; Path=/; HttpOnly; Secure; SameSite=Lax",
      "__Host-wg_theme=dark; Path=/; Secure; SameSite=Lax",
    ]);
  });

  it("passes the backend's status and content type back", async () => {
    const { res } = await forwarded("http://club.localhost:3000/api/club/auth/me");
    expect(res.status).toBe(401);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
  });

  it("hands a redirect back instead of following it", async () => {
    const res = await proxy(fakeRequest("http://club.localhost:3000/api/club/redirect"));
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("http://elsewhere.example.test/");
  });

  it("answers 502 when the backend is down", async () => {
    setTestEnv({ BACKEND_URL: "http://127.0.0.1:9" });
    const res = await proxy(fakeRequest("http://club.localhost:3000/api/public/clock"));
    expect(res.status).toBe(502);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
  });
});

// answers nothing until told to, or sends the headers and holds the body
async function slowBackend(mode: "silent" | "headersFirst") {
  const open: ServerResponse[] = [];
  const server = createServer((_req, res) => {
    open.push(res);
    if (mode === "headersFirst") res.writeHead(200, { "content-type": "image/webp" }).flushHeaders();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    finish: () => open.forEach((res) => res.end("photo")),
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe("a backend that hangs", () => {
  afterEach(() => vi.useRealTimers());

  it("answers 504 after 10 seconds instead of waiting for ever", async () => {
    const slow = await slowBackend("silent");
    try {
      setTestEnv({ BACKEND_URL: slow.url });
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const answer = proxy(fakeRequest("http://admin.localhost:3000/api/admin/board"));
      await vi.advanceTimersByTimeAsync(10_000);
      const res = await answer;
      expect(res.status).toBe(504);
      expect(await res.json()).toMatchObject({ type: "gateway-timeout", title: "errors.gatewayTimeout" });
    } finally {
      await slow.close();
    }
  });

  it("doesn't cut off an answer that has started, however long the rest takes", async () => {
    const slow = await slowBackend("headersFirst");
    try {
      setTestEnv({ BACKEND_URL: slow.url });
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const res = await proxy(fakeRequest("http://localhost:3000/api/public/listings/x/photos/y"));
      await vi.advanceTimersByTimeAsync(60_000);
      slow.finish();
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("photo");
    } finally {
      await slow.close();
    }
  });

  it("gives the slow routes longer", () => {
    expect(timeoutFor("/api/admin/board")).toBe(10_000);
    expect(timeoutFor("/api/demo/reset")).toBe(90_000);
    expect(timeoutFor("/api/demo/clock")).toBe(90_000);
    expect(timeoutFor("/api/club/uploads/0190a/complete")).toBe(30_000);
    expect(timeoutFor("/api/admin/reports/takings")).toBe(30_000);
    expect(timeoutFor("/api/demo/reset/../../admin/board")).toBe(10_000);
  });
});
