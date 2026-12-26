import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { GET as enterWithCode } from "@/app/root/enter/[code]/route";
import { GET as hopOnAdmin } from "@/app/admin/enter/hop/route";
import { GET as hopOnClub } from "@/app/club/enter/hop/route";
import { GET as toClub } from "@/app/root/to-club/route";
import { API_KEY, setTestEnv } from "./support/env";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
});
afterAll(() => backend.close());
beforeEach(() => {
  backend.reset();
  setTestEnv({ BACKEND_URL: backend.url, DEMO_MODE: "true" });
});

const ACCESS = "__Host-wg_access=access-token-access-token; Path=/; HttpOnly; Secure; SameSite=Lax";
const PERSONA = "0193b6c0-0000-7000-8000-000000000001";

// what proxy.ts hands the route after the rewrite
const routed = (url: string, site: string) =>
  new NextRequest(url, { headers: { "x-wg-site": site, "x-wg-client-ip": "192.0.2.10" } });

const enter = (code: string) =>
  enterWithCode(routed(`http://localhost:3000/enter/${code}`, "root"), { params: Promise.resolve({ code }) });

describe("/enter/<code>", () => {
  it("trades the code for the access cookie and lands on the Demo Hub", async () => {
    backend.on("POST /api/demo/enter", { status: 204, headers: { "set-cookie": ACCESS } });
    const res = await enter("live-link-code");

    const [call] = backend.callsTo("POST /api/demo/enter");
    expect(call?.body).toEqual({ code: "live-link-code" });
    expect(call?.headers).toMatchObject({ "x-wg-key": API_KEY, "x-wg-site": "root", "x-wg-client-ip": "192.0.2.10" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/demo");
    expect(res.headers.getSetCookie()).toEqual([ACCESS]);
  });

  it("sends a wrong code back to the gate with the same error every time", async () => {
    backend.on("POST /api/demo/enter", problemReply("unauthorized", 401));
    const res = await enter("wrong-code-wrong");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("http://localhost:3000/?error=wrong-code");
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("tells the gate how long a lockout lasts", async () => {
    backend.on("POST /api/demo/enter", problemReply("locked", 429, { retryAfterSeconds: 1800 }));
    const res = await enter("another-wrong-one");
    expect(res.headers.get("location")).toBe("http://localhost:3000/?error=locked&retry=1800");
  });

  it("doesn't exist with Demo Mode off", async () => {
    setTestEnv({ BACKEND_URL: backend.url, DEMO_MODE: "false" });
    expect((await enter("live-link-code")).status).toBe(404);
    expect(backend.calls).toHaveLength(0);
  });
});

describe("/enter/hop", () => {
  const hop = (query: string) => hopOnAdmin(routed(`http://admin.localhost:3000/enter/hop${query}`, "admin"));

  it("redeems the token for this site's cookie and opens sign-in with the persona picked", async () => {
    backend.on("POST /api/demo/hop/redeem", { status: 204, headers: { "set-cookie": ACCESS } });
    const res = await hop(`?t=hop-token-hop-token-hop-token&persona=${PERSONA}`);

    const [call] = backend.callsTo("POST /api/demo/hop/redeem");
    expect(call?.body).toEqual({ token: "hop-token-hop-token-hop-token" });
    expect(call?.headers["x-wg-site"]).toBe("admin");
    expect(res.headers.get("location")).toBe(`http://admin.localhost:3000/sign-in?persona=${PERSONA}`);
    expect(res.headers.getSetCookie()).toEqual([ACCESS]);
  });

  it("drops a persona that isn't an id", async () => {
    backend.on("POST /api/demo/hop/redeem", { status: 204, headers: { "set-cookie": ACCESS } });
    const res = await hop("?t=hop-token-hop-token-hop-token&persona=https://evil.example");
    expect(res.headers.get("location")).toBe("http://admin.localhost:3000/sign-in");
  });

  it("sends a used or expired token to the gate", async () => {
    backend.on("POST /api/demo/hop/redeem", problemReply("invalid-token", 401));
    const res = await hop("?t=hop-token-hop-token-hop-token");
    expect(res.headers.get("location")).toBe("http://admin.localhost:3000/?error=invalid-token");
  });
});

const PICKS = "/book?size=L&services=premium_car_wash%2Chydro_sealant";
// each would leave the site if it were followed
const ELSEWHERE = [
  "https://evil.example/book",
  "//evil.example/book",
  "/\\evil.example",
  "/.//evil.example",
  "javascript:alert(1)",
  "/api/club/auth/sign-out",
];
const withNext = (next: string) => new URLSearchParams({ next });

describe("/enter/hop with a page to open", () => {
  const hop = (next: string) =>
    hopOnClub(routed(`http://club.localhost:3000/enter/hop?t=hop-token-hop-token-hop-token&${withNext(next)}`, "club"));

  it("opens it with its whole query", async () => {
    backend.on("POST /api/demo/hop/redeem", { status: 204, headers: { "set-cookie": ACCESS } });
    const res = await hop(PICKS);
    expect(res.headers.get("location")).toBe(`http://club.localhost:3000${PICKS}`);
    expect(res.headers.getSetCookie()).toEqual([ACCESS]);
  });

  it.each(ELSEWHERE)("opens sign-in instead of %s", async (next) => {
    backend.on("POST /api/demo/hop/redeem", { status: 204, headers: { "set-cookie": ACCESS } });
    expect((await hop(next)).headers.get("location")).toBe("http://club.localhost:3000/sign-in");
  });

  it("keeps the page under the gate when the token is used or expired", async () => {
    backend.on("POST /api/demo/hop/redeem", problemReply("invalid-token", 401));
    expect((await hop(PICKS)).headers.get("location")).toBe(`http://club.localhost:3000${PICKS}&error=invalid-token`);
    expect((await hop("/garage")).headers.get("location")).toBe(
      "http://club.localhost:3000/garage?error=invalid-token",
    );
    expect((await hop("//evil.example")).headers.get("location")).toBe(
      "http://club.localhost:3000/?error=invalid-token",
    );
  });
});

describe("/to-club", () => {
  const go = (next: string) => {
    const request = routed(`http://localhost:3000/to-club?${withNext(next)}`, "root");
    request.cookies.set("__Host-wg_access", "access-token-access-token");
    request.cookies.set("__Host-wg_session", "session-session-session");
    return toClub(request);
  };
  const token = { status: 200, body: { token: "hop-token-hop-token-hop-token", expiresInSeconds: 60 } };

  it("trades the visitor's access here for a one-use token, and keeps the picks", async () => {
    backend.on("POST /api/demo/hop", token);
    const res = await go(PICKS);

    const [call] = backend.callsTo("POST /api/demo/hop");
    expect(call?.body).toEqual({ site: "club" });
    expect(call?.headers).toMatchObject({ "x-wg-site": "root", cookie: "__Host-wg_access=access-token-access-token" });
    const to = new URL(res.headers.get("location")!);
    expect(res.status).toBe(303);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(to.origin + to.pathname).toBe("http://club.localhost:3000/enter/hop");
    expect(Object.fromEntries(to.searchParams)).toEqual({ t: "hop-token-hop-token-hop-token", next: PICKS });
  });

  it.each(ELSEWHERE)("never leads to %s", async (next) => {
    backend.on("POST /api/demo/hop", token);
    const to = new URL((await go(next)).headers.get("location")!);
    expect(to.origin).toBe("http://club.localhost:3000");
    expect(to.searchParams.get("next")).toBe("/");
  });

  it("still leads to the page when there's no token to be had", async () => {
    backend.on("POST /api/demo/hop", problemReply("internal", 500));
    expect((await go(PICKS)).headers.get("location")).toBe(`http://club.localhost:3000${PICKS}`);
  });

  it("doesn't exist with Demo Mode off", async () => {
    setTestEnv({ BACKEND_URL: backend.url, DEMO_MODE: "false" });
    expect((await go(PICKS)).status).toBe(404);
    expect(backend.calls).toHaveLength(0);
  });
});
