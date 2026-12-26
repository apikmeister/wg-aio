import { beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { setTestEnv } from "./support/env";
import { fakeRequest } from "./support/request";

beforeEach(() => setTestEnv());

const rewrittenTo = (res: Response) => {
  const target = res.headers.get("x-middleware-rewrite");
  return target ? new URL(target).pathname : null;
};

describe("host routing", () => {
  it("sends the root host to the public site", async () => {
    const res = await proxy(fakeRequest("http://localhost:3000/"));
    expect(rewrittenTo(res)).toBe("/root");
  });

  it("sends club. to the Member App", async () => {
    const res = await proxy(fakeRequest("http://club.localhost:3000/sign-in?ref=ABC"));
    expect(rewrittenTo(res)).toBe("/club/sign-in");
    expect(new URL(res.headers.get("x-middleware-rewrite")!).search).toBe("?ref=ABC");
  });

  it("keeps a Referral link's code on the public site, the gate included, and nothing else's", async () => {
    const kept = async (url: string) => (await proxy(fakeRequest(url))).headers.get("set-cookie") ?? "";
    expect(await kept("http://localhost:3000/?ref=k7rw2mpa")).toMatch(/^__Host-wg_ref=K7RW2MPA;.*Secure; HttpOnly/i);
    expect(await kept("http://localhost:3000/?ref=nope;x=1")).toBe("");
    expect(await kept("http://club.localhost:3000/sign-in?ref=K7RW2MPA")).toBe("");
    setTestEnv({ DEMO_MODE: "true" });
    expect(await kept("http://localhost:3000/?ref=K7RW2MPA")).toContain("__Host-wg_ref=K7RW2MPA");
  });

  it("sends admin. to the Admin Portal", async () => {
    const res = await proxy(fakeRequest("http://admin.localhost:3000/jobs"));
    expect(rewrittenTo(res)).toBe("/admin/jobs");
  });

  it("can't reach another site's pages through the root host", async () => {
    const res = await proxy(fakeRequest("http://localhost:3000/admin/jobs"));
    expect(rewrittenTo(res)).toBe("/root/admin/jobs");
  });

  it("refuses a host it doesn't know", async () => {
    const res = await proxy(fakeRequest("http://evil.example/sign-in"));
    expect(res.status).toBe(404);
    expect(rewrittenTo(res)).toBeNull();
  });

  it("follows the hostnames in the settings", async () => {
    setTestEnv({ ORIGIN_CLUB: "https://members.example.test" });
    const res = await proxy(fakeRequest("https://members.example.test/"));
    expect(rewrittenTo(res)).toBe("/club");
  });

  it("lets the backend reach the cache-refresh hook on any host", async () => {
    const res = await proxy(fakeRequest("http://web:3000/_internal/revalidate", { method: "POST" }));
    expect(res.status).toBe(200);
    expect(rewrittenTo(res)).toBeNull();
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });

  it("serves public files such as the manifests as they are", async () => {
    const res = await proxy(fakeRequest("http://club.localhost:3000/assets/club.webmanifest"));
    expect(rewrittenTo(res)).toBeNull();
    expect(res.headers.get("x-middleware-next")).toBe("1");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("tells the page which site it is on, ignoring a visitor's claim", async () => {
    const res = await proxy(fakeRequest("http://club.localhost:3000/", { headers: { "x-wg-site": "admin" } }));
    expect(res.headers.get("x-middleware-request-x-wg-site")).toBe("club");
  });

  it("tells the page the path and query the visitor asked for, ignoring their own claim", async () => {
    const res = await proxy(
      fakeRequest("http://club.localhost:3000/book?size=M&services=fine_polish", {
        headers: { "x-wg-path": "//evil.example" },
      }),
    );
    expect(res.headers.get("x-middleware-request-x-wg-path")).toBe("/book?size=M&services=fine_polish");
  });

  it("strips the same visitor headers from a page request as from an /api call", async () => {
    const res = await proxy(
      fakeRequest("http://club.localhost:3000/", {
        headers: {
          "x-wg-anything": "nope",
          "x-forwarded-host": "admin.localhost:3000",
          "x-forwarded-proto": "https",
          "x-middleware-subrequest": "proxy",
          forwarded: "for=198.51.100.66",
          "x-real-ip": "198.51.100.66",
          "x-nextjs-request-id": "abc",
          accept: "text/html",
        },
      }),
    );
    const kept = res.headers.get("x-middleware-override-headers")!.split(",");
    expect(kept.filter((n) => /^x-(forwarded|middleware)-/.test(n))).toEqual([]);
    expect(kept).not.toContain("forwarded");
    expect(kept).not.toContain("x-real-ip");
    expect(kept.filter((n) => n.startsWith("x-wg-")).sort()).toEqual(["x-wg-client-ip", "x-wg-path", "x-wg-site"]);
    expect(kept).toEqual(expect.arrayContaining(["accept", "host", "x-nextjs-request-id"]));
  });
});

describe("security headers", () => {
  const directives = (csp: string | null) =>
    new Map(
      (csp ?? "")
        .split(";")
        .map((d) => d.trim().split(/\s+/))
        .filter((parts) => parts[0])
        .map(([name, ...values]) => [name!, values]),
    );

  it("sends a nonce-based CSP without unsafe-eval that forbids framing", async () => {
    vi.stubEnv("NODE_ENV", "production");
    setTestEnv({ STORAGE_ORIGIN: "https://photos.example.test" });
    const res = await proxy(fakeRequest("http://club.localhost:3000/"));
    const csp = res.headers.get("content-security-policy");
    const d = directives(csp);

    const nonce = d.get("script-src")?.find((v) => v.startsWith("'nonce-"));
    expect(nonce).toMatch(/^'nonce-[A-Za-z0-9+/=]{16,}'$/);
    expect(d.get("script-src")).toContain("'strict-dynamic'");
    expect(csp).not.toContain("unsafe-eval");
    expect(d.get("script-src")).not.toContain("'unsafe-inline'");
    expect(d.get("frame-ancestors")).toEqual(["'none'"]);
    expect(d.get("object-src")).toEqual(["'none'"]);
    expect(d.get("base-uri")).toEqual(["'none'"]);
    expect(d.get("default-src")).toEqual(["'self'"]);
    // photos go to and come from the bucket directly
    expect(d.get("connect-src")).toEqual(["'self'", "https://photos.example.test"]);
    expect(d.get("img-src")).toContain("https://photos.example.test");
    vi.unstubAllEnvs();
  });

  it("hands the page the same nonce, fresh on every request", async () => {
    const one = await proxy(fakeRequest("http://localhost:3000/"));
    const two = await proxy(fakeRequest("http://localhost:3000/"));
    const csp = one.headers.get("content-security-policy")!;
    expect(one.headers.get("x-middleware-request-content-security-policy")).toBe(csp);
    expect(csp).toContain(`'nonce-${one.headers.get("x-middleware-request-x-nonce")}'`);
    expect(csp).not.toBe(two.headers.get("content-security-policy"));
  });

  it("ignores a nonce or CSP the visitor sends", async () => {
    const res = await proxy(
      fakeRequest("http://localhost:3000/", {
        headers: { "x-nonce": "attacker", "content-security-policy": "script-src *" },
      }),
    );
    expect(res.headers.get("x-middleware-request-x-nonce")).not.toBe("attacker");
    expect(res.headers.get("content-security-policy")).not.toContain("script-src *");
  });

  const expected = {
    "referrer-policy": "strict-origin-when-cross-origin",
    "x-content-type-options": "nosniff",
    "strict-transport-security": "max-age=31536000; includeSubDomains",
    "permissions-policy": "camera=()",
  };

  for (const url of ["http://localhost:3000/", "http://admin.localhost:3000/sign-in", "http://evil.example/"]) {
    it(`sends the other security headers on ${url}`, async () => {
      const res = await proxy(fakeRequest(url));
      for (const [name, value] of Object.entries(expected)) expect(res.headers.get(name)).toBe(value);
    });
  }

  it("allows the camera only on the check-in scanner and the admin photo pages", async () => {
    const job = "0193b6c0-0000-7000-8000-000000000001";
    const policy = async (url: string) => (await proxy(fakeRequest(url))).headers.get("permissions-policy");
    for (const path of ["/check-in", `/jobs/${job}`, `/my-jobs/${job}`]) {
      expect(await policy(`http://admin.localhost:3000${path}`)).toBe("camera=(self)");
    }
    for (const url of [
      "http://admin.localhost:3000/board",
      "http://admin.localhost:3000/jobs",
      `http://admin.localhost:3000/check-in/${job}`,
      `http://club.localhost:3000/jobs/${job}`,
      "http://club.localhost:3000/check-in",
    ]) {
      expect(await policy(url)).toBe("camera=()");
    }
  });

  it("sends them on a refused /api/internal call too", async () => {
    const res = await proxy(fakeRequest("http://localhost:3000/api/internal/run-due"));
    for (const [name, value] of Object.entries(expected)) expect(res.headers.get(name)).toBe(value);
  });
});

describe("/api/internal", () => {
  const paths = [
    "/api/internal/run-due",
    "/api/internal",
    "/api/internal/health?x=1",
    "/api/%69nternal/run-due",
    "/api/club/..%2Finternal/run-due",
    "/api/club/%2e%2e/internal/run-due",
  ];

  for (const path of paths) {
    it(`is never forwarded: ${path}`, async () => {
      for (const host of ["localhost:3000", "club.localhost:3000", "admin.localhost:3000"]) {
        const res = await proxy(fakeRequest(`http://${host}${path}`, { method: "POST" }));
        expect(res.status).toBe(404);
        expect(rewrittenTo(res)).toBeNull();
      }
    });
  }
});
