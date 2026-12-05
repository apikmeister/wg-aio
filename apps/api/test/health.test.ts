import { describe, expect, it } from "vitest";
import { routes } from "@wg/contract";
import { app } from "../src/app.js";

describe("the backend", () => {
  it("answers the health check on /api/internal/health (spec §3.4: never forwarded by apps/web)", async () => {
    const res = await app.request("/api/internal/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("does not serve health outside /api/internal", async () => {
    expect((await app.request("/api/health")).status).toBe(404);
  });

  it("implements every route in the contract", () => {
    const served = new Set(
      app.openAPIRegistry.definitions.filter((d) => d.type === "route").map((d) => `${d.route.method} ${d.route.path}`),
    );
    for (const r of routes) expect(served, `${r.method} ${r.path}`).toContain(`${r.method} ${r.path}`);
  });
});
