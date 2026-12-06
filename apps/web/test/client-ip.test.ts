import { beforeEach, describe, expect, it } from "vitest";
import { clientIp } from "@/lib/server/forward";
import { proxy } from "@/proxy";
import { setTestEnv } from "./support/env";
import { fakeRequest } from "./support/request";

const xff = (value: string) => new Headers({ "x-forwarded-for": value });

describe("clientIp", () => {
  it("takes the rightmost entry behind one proxy", () => {
    expect(clientIp(xff("198.51.100.66, 203.0.113.9"), 1)).toBe("203.0.113.9");
  });

  it("takes the second from the right behind two", () => {
    expect(clientIp(xff("198.51.100.66, 203.0.113.9, 10.0.0.2"), 2)).toBe("203.0.113.9");
  });

  it("ignores a forged entry on the left", () => {
    expect(clientIp(xff("1.2.3.4, 5.6.7.8, 203.0.113.9, 10.0.0.2"), 2)).toBe("203.0.113.9");
  });

  it("refuses a header with fewer entries than proxies", () => {
    expect(clientIp(xff("203.0.113.9"), 2)).toBeNull();
    expect(clientIp(new Headers(), 1)).toBeNull();
  });

  it("strips a port", () => {
    expect(clientIp(xff("203.0.113.9:51000"), 1)).toBe("203.0.113.9");
    expect(clientIp(xff("[2001:db8::1]:443"), 1)).toBe("2001:db8::1");
    expect(clientIp(xff("2001:db8::1"), 1)).toBe("2001:db8::1");
  });

  for (const garbage of ["", "unknown", "999.1.1.1", "203.0.113.9:http", "[203.0.113.9]", "[::1", "::1]:80", "a b"]) {
    it(`refuses ${JSON.stringify(garbage)}`, () => {
      expect(clientIp(xff(`198.51.100.66, ${garbage}`), 1)).toBeNull();
    });
  }
});

describe("the client IP on requests", () => {
  beforeEach(() => setTestEnv({ TRUSTED_PROXY_HOPS: "2" }));

  const refused = async (res: Response) => {
    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toBe("application/problem+json");
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  };

  it("hands the page the address the outer proxy saw, never the visitor's own claim", async () => {
    const res = await proxy(
      fakeRequest("http://club.localhost:3000/", {
        headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.9, 10.0.0.2", "x-wg-client-ip": "1.2.3.4" },
      }),
    );
    expect(res.headers.get("x-middleware-request-x-wg-client-ip")).toBe("203.0.113.9");
  });

  it("refuses a page request that skipped a proxy", async () => {
    await refused(
      await proxy(fakeRequest("http://club.localhost:3000/", { headers: { "x-forwarded-for": "10.0.0.2" } })),
    );
  });

  it("refuses an /api call that skipped a proxy", async () => {
    await refused(await proxy(fakeRequest("http://club.localhost:3000/api/public/clock", { socketIp: null })));
  });

  it("refuses an address that isn't one", async () => {
    const headers = { "x-forwarded-for": "nonsense, 10.0.0.2" };
    await refused(await proxy(fakeRequest("http://admin.localhost:3000/api/public/clock", { headers })));
    await refused(await proxy(fakeRequest("http://admin.localhost:3000/", { headers })));
  });
});
