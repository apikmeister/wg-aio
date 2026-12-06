import { createRoute, z } from "@hono/zod-openapi";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { Config } from "../src/config.js";
import { createKeyRejections } from "../src/http/key-rejections.js";
import { DEMO } from "./demo-support.js";
import { config, deps, headers, KEY, NEXT_KEY } from "./support.js";

function testApp(overrides: Partial<Config> = {}) {
  const app = createApp({ ...config, ...overrides }, deps);
  app.all("/api/:area/echo", (c) => c.json({ site: c.get("site"), clientIp: c.get("clientIp") }));
  return app;
}

describe("API key", () => {
  it("refuses a request with no key", async () => {
    const res = await testApp().request("/api/club/echo", { headers: { "x-wg-site": "club" } });
    expect(res.status).toBe(401);
  });

  it("refuses a wrong key, even one of the right length", async () => {
    const wrong = KEY.slice(0, -1) + "x";
    const res = await testApp().request("/api/club/echo", { headers: { ...headers("club"), "x-wg-key": wrong } });
    expect(res.status).toBe(401);
  });

  it("accepts the next key so keys rotate without downtime", async () => {
    const res = await testApp().request("/api/public/echo", { headers: { ...headers("club"), "x-wg-key": NEXT_KEY } });
    expect(res.status).toBe(200);
  });

  it("ignores a spoofed site header when there's no key", async () => {
    const res = await testApp().request("/api/admin/echo", { headers: { "x-wg-site": "admin" } });
    expect(res.status).toBe(401);
  });

  it("trusts the site and client IP once the key checks out", async () => {
    const res = await testApp().request("/api/public/echo", { headers: headers("club") });
    expect(await res.json()).toEqual({ site: "club", clientIp: "203.0.113.7" });
  });

  it("logs and counts a rejected key, without the key itself", async () => {
    const lines: string[] = [];
    const keyRejections = createKeyRejections((line) => lines.push(line));
    const app = createApp(config, { ...deps, keyRejections });
    await app.request("/api/club/echo", { headers: { ...headers("club"), "x-wg-key": "guess-guess-guess" } });
    await app.request("/api/club/echo", { headers: { "x-wg-site": "club" } });
    expect(keyRejections.count("api")).toBe(2);
    expect(lines).toHaveLength(2);
    expect(lines.join("\n")).not.toContain("guess-guess-guess");
  });
});

describe("prefix and site binding", () => {
  const get = (path: string, site: string, overrides: Partial<Config> = {}) =>
    testApp(overrides).request(path, { headers: headers(site) });

  // past the site check, a request with no session stops at 401
  it("serves /api/admin only to the admin site", async () => {
    expect((await get("/api/admin/echo", "admin")).status).toBe(401);
    expect((await get("/api/admin/echo", "club")).status).toBe(403);
    expect((await get("/api/admin/echo", "root")).status).toBe(403);
  });

  it("serves /api/club only to the club site", async () => {
    expect((await get("/api/club/echo", "club")).status).toBe(401);
    expect((await get("/api/club/echo", "admin")).status).toBe(403);
  });

  it("refuses a site it doesn't know", async () => {
    expect((await get("/api/public/echo", "evil")).status).toBe(403);
  });

  it("lets any site read /api/public, but only root change anything there", async () => {
    expect((await get("/api/public/echo", "club")).status).toBe(200);
    const post = (site: "root" | "club") =>
      testApp().request("/api/public/echo", {
        method: "POST",
        headers: headers(site, { origin: config.origins[site], "x-requested-with": "wg-web" }),
      });
    expect((await post("root")).status).toBe(200);
    expect((await post("club")).status).toBe(403);
  });

  // past the 404, a request with no access cookie stops at the Access Code gate
  it("hides /api/demo unless Demo Mode is on", async () => {
    expect((await get("/api/demo/echo", "club")).status).toBe(404);
    expect((await get("/api/demo/echo", "club", { demoMode: true, demo: DEMO })).status).toBe(403);
  });

  it("refuses any other prefix", async () => {
    expect((await get("/api/secret/echo", "admin")).status).toBe(404);
  });
});

describe("state-changing requests", () => {
  const send = (method: string, extra: Record<string, string>) =>
    testApp().request("/api/public/echo", { method, headers: headers("root", extra) });
  const good = { origin: "https://wg.test", "x-requested-with": "wg-web" };

  it("go through with the site's own Origin and X-Requested-With", async () => {
    expect((await send("POST", good)).status).toBe(200);
  });

  it("are refused without an Origin", async () => {
    expect((await send("POST", { "x-requested-with": "wg-web" })).status).toBe(403);
    expect((await send("DELETE", { "x-requested-with": "wg-web" })).status).toBe(403);
  });

  it("are refused from another site's Origin", async () => {
    expect((await send("PUT", { ...good, origin: "https://club.wg.test" })).status).toBe(403);
    expect((await send("PATCH", { ...good, origin: "https://evil.test" })).status).toBe(403);
  });

  it("are refused without X-Requested-With: wg-web", async () => {
    expect((await send("POST", { origin: good.origin })).status).toBe(403);
    expect((await send("POST", { ...good, "x-requested-with": "XMLHttpRequest" })).status).toBe(403);
  });
});

describe("responses", () => {
  it("send errors as problem+json with a stable type and a traceId", async () => {
    const res = await testApp().request("/api/club/echo");
    expect(res.headers.get("content-type")).toBe("application/problem+json");
    const body = (await res.json()) as { traceId: string };
    expect(body).toEqual({
      type: "/problems/unauthorized",
      title: "errors.unauthorized",
      status: 401,
      traceId: expect.any(String),
    });
    expect(body.traceId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("are never cached and never sniffed, errors included", async () => {
    for (const res of [
      await testApp().request("/api/club/echo", { headers: headers("club") }),
      await testApp().request("/api/club/echo"),
      await testApp().request("/nowhere"),
    ]) {
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    }
  });

  it("hide what went wrong inside a crash", async () => {
    const app = testApp();
    app.get("/api/public/boom", () => {
      throw new Error("db password is hunter2");
    });
    const res = await app.request("/api/public/boom", { headers: headers("club") });
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).toContain("/problems/internal");
    expect(text).not.toContain("hunter2");
  });

  describe("for bad input", () => {
    // shaped like a contract schema: strict, so unknown fields are refused
    const Car = z.strictObject({ plate: z.string().min(2), year: z.number() });
    const route = createRoute({
      method: "post",
      path: "/api/public/cars",
      request: { body: { content: { "application/json": { schema: Car } }, required: true } },
      responses: { 204: { description: "saved" } },
    });
    const send = (body: string, contentType = "application/json") => {
      const app = testApp();
      app.openapi(route, (c) => c.body(null, 204));
      return app.request("/api/public/cars", {
        method: "POST",
        headers: {
          ...headers("root", { origin: "https://wg.test", "x-requested-with": "wg-web" }),
          "content-type": contentType,
        },
        body,
      });
    };
    const problemOf = async (res: Response) => (await res.json()) as { type: string; errors?: { path: string }[] };

    it("list the bad fields", async () => {
      const res = await send(JSON.stringify({ plate: "W", year: "2020" }));
      expect(res.status).toBe(400);
      const body = await problemOf(res);
      expect(body.type).toBe("/problems/validation");
      expect(body.errors?.map((e) => e.path).sort()).toEqual(["plate", "year"]);
    });

    it("refuse fields the schema doesn't know", async () => {
      const res = await send(JSON.stringify({ plate: "WXY 123", year: 2020, isAdmin: true }));
      expect(res.status).toBe(400);
      expect((await problemOf(res)).type).toBe("/problems/validation");
    });

    it("answer broken JSON with a 400, not a crash", async () => {
      const res = await send("{plate");
      expect(res.status).toBe(400);
      expect(res.headers.get("content-type")).toBe("application/problem+json");
    });

    it("answer the wrong content type with a 4xx problem, not a crash", async () => {
      const res = await send(JSON.stringify({ plate: "WXY 123", year: 2020 }), "text/plain");
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      expect(res.headers.get("content-type")).toBe("application/problem+json");
    });
  });
});
