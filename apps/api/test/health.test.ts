import { describe, expect, it } from "vitest";
import { routes } from "@wg/contract";
import { createApp } from "../src/app.js";
import { config, deps, headers } from "./support.js";

const app = createApp(config, deps);

describe("the backend", () => {
  it("answers the health check on /api/internal/health without a key", async () => {
    const res = await app.request("/api/internal/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("does not serve health outside /api/internal", async () => {
    expect((await app.request("/api/health", { headers: headers("root") })).status).toBe(404);
  });

  it("implements every route in the contract", () => {
    const served = new Set(
      app.openAPIRegistry.definitions.filter((d) => d.type === "route").map((d) => `${d.route.method} ${d.route.path}`),
    );
    for (const r of routes) expect(served, `${r.method} ${r.path}`).toContain(`${r.method} ${r.path}`);
  });
});
