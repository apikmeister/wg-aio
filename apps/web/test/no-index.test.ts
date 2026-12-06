import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import nextConfig from "@/next.config";
import { proxy } from "@/proxy";
import { setTestEnv } from "./support/env";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { fakeRequest } from "./support/request";

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
});
afterAll(() => backend.close());
beforeEach(() => {
  backend.reset();
  backend.on("POST /api/demo/access-check", problemReply("forbidden", 403));
  setTestEnv({ BACKEND_URL: backend.url, DEMO_MODE: "true" });
});

describe("never indexed", () => {
  for (const host of ["localhost:3000", "club.localhost:3000", "admin.localhost:3000"]) {
    it(`serves a robots.txt on ${host} that disallows everything, without the access cookie`, async () => {
      const res = await proxy(fakeRequest(`http://${host}/robots.txt`));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
      expect(await res.text()).toBe("User-agent: *\nDisallow: /\n");
    });
  }

  const urls = [
    "http://localhost:3000/",
    "http://localhost:3000/robots.txt",
    "http://club.localhost:3000/sign-in",
    "http://admin.localhost:3000/api/admin/auth/me",
    "http://localhost:3000/assets/icon.svg",
    "http://localhost:3000/api/internal/run-due",
    "http://web:3000/_internal/revalidate",
    "http://evil.example/",
  ];
  for (const url of urls) {
    it(`sends X-Robots-Tag on ${url}`, async () => {
      const res = await proxy(fakeRequest(url));
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    });
  }

  it("sends it with Demo Mode off too", async () => {
    setTestEnv({ BACKEND_URL: backend.url, DEMO_MODE: "false" });
    const res = await proxy(fakeRequest("http://localhost:3000/"));
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("sends it on Next's static files, which skip the proxy", async () => {
    const rules = await nextConfig.headers!();
    const statics = rules.find((r) => r.source === "/_next/:path*");
    expect(statics?.headers).toContainEqual({ key: "X-Robots-Tag", value: "noindex, nofollow" });
  });
});
