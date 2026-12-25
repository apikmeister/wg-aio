import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { API_KEY, setTestEnv } from "./support/env";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { fakeRequest, SOCKET_IP } from "./support/request";

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
});
afterAll(() => backend.close());
afterEach(() => vi.useRealTimers());

let n = 0;
// a fresh token per test, since the proxy remembers good ones
const token = () => `access-token-access-token-access-token-${++n}`;
let valid: string;

beforeEach(() => {
  backend.reset();
  setTestEnv({ BACKEND_URL: backend.url, DEMO_MODE: "true" });
  valid = token();
  backend.on("POST /api/demo/access-check", (call) =>
    call.headers.cookie === `__Host-wg_access=${valid}` ? { status: 204 } : problemReply("forbidden", 403),
  );
});

const rewrittenTo = (res: Response) => {
  const target = res.headers.get("x-middleware-rewrite");
  return target ? new URL(target).pathname + new URL(target).search : null;
};
const gateFlag = (res: Response) => res.headers.get("x-middleware-request-x-wg-gate");
const withCookie = (value: string, extra = "") => ({ headers: { cookie: `${extra}__Host-wg_access=${value}` } });

describe("the Access Code gate", () => {
  for (const host of ["localhost:3000", "club.localhost:3000", "admin.localhost:3000"]) {
    it(`shows only the gate on ${host} without the access cookie`, async () => {
      const res = await proxy(fakeRequest(`http://${host}/sign-in`));
      expect(rewrittenTo(res)).toBe("/gate");
      expect(gateFlag(res)).toBe("1");
      expect(backend.callsTo("POST /api/demo/access-check")).toHaveLength(0);
    });
  }

  it("asks the backend, so a made-up cookie still gets the gate", async () => {
    const res = await proxy(
      fakeRequest("http://admin.localhost:3000/", withCookie("forged-forged-forged-forged-forged", "theme=dark; ")),
    );
    expect(rewrittenTo(res)).toBe("/gate");
    const [check] = backend.callsTo("POST /api/demo/access-check");
    expect(check?.headers).toMatchObject({
      "x-wg-key": API_KEY,
      "x-wg-site": "admin",
      "x-wg-client-ip": SOCKET_IP,
      origin: "http://admin.localhost:3000",
      "x-requested-with": "wg-web",
      // only the access cookie goes along
      cookie: "__Host-wg_access=forged-forged-forged-forged-forged",
    });
  });

  it("never lets an encoded access cookie smuggle other cookies to the backend", async () => {
    const smuggled = encodeURIComponent(`${valid}; __Host-wg_session=session-session-session`);
    const res = await proxy(fakeRequest("http://localhost:3000/", withCookie(smuggled)));
    expect(rewrittenTo(res)).toBe("/gate");
    for (const check of backend.callsTo("POST /api/demo/access-check")) {
      expect(check.headers.cookie).toMatch(/^__Host-wg_access=[\w-]+$/);
    }
  });

  it("serves the page with a cookie the backend accepts", async () => {
    const res = await proxy(fakeRequest("http://club.localhost:3000/sign-in?persona=x", withCookie(valid)));
    expect(rewrittenTo(res)).toBe("/club/sign-in?persona=x");
    expect(gateFlag(res)).toBeNull();
  });

  it("keeps the query, so the gate can say why the code failed", async () => {
    const res = await proxy(fakeRequest("http://localhost:3000/?error=wrong-code"));
    expect(rewrittenTo(res)).toBe("/gate?error=wrong-code");
  });

  it("shows the gate after a wrong /enter code even to a visitor who already has access", async () => {
    for (const query of ["?error=wrong-code", "?error=locked&retry=1800", "?error=invalid-token"]) {
      const res = await proxy(fakeRequest(`http://localhost:3000/${query}`, withCookie(valid)));
      expect(rewrittenTo(res), query).toBe(`/gate${query}`);
      expect(gateFlag(res), query).toBe("1");
    }
  });

  it("serves the page for any other query", async () => {
    const res = await proxy(fakeRequest("http://localhost:3000/?error=something-else", withCookie(valid)));
    expect(rewrittenTo(res)).toBe("/root?error=something-else");
  });

  it("remembers a good cookie for a minute, then asks again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await proxy(fakeRequest("http://localhost:3000/", withCookie(valid)));
    await proxy(fakeRequest("http://localhost:3000/demo", withCookie(valid)));
    expect(backend.callsTo("POST /api/demo/access-check")).toHaveLength(1);

    vi.advanceTimersByTime(61_000);
    await proxy(fakeRequest("http://localhost:3000/", withCookie(valid)));
    expect(backend.callsTo("POST /api/demo/access-check")).toHaveLength(2);
  });

  it("remembers per site, since each site has its own cookie", async () => {
    await proxy(fakeRequest("http://localhost:3000/", withCookie(valid)));
    await proxy(fakeRequest("http://club.localhost:3000/", withCookie(valid)));
    expect(backend.callsTo("POST /api/demo/access-check").map((c) => c.headers["x-wg-site"])).toEqual(["root", "club"]);
  });

  it("flags the gate as unreachable, not refused, when the backend can't be reached", async () => {
    setTestEnv({ BACKEND_URL: "http://127.0.0.1:9", DEMO_MODE: "true" });
    const res = await proxy(fakeRequest("http://localhost:3000/", withCookie(token())));
    expect(rewrittenTo(res)).toBe("/gate");
    expect(gateFlag(res)).toBe("unreachable");
  });

  it("treats a backend error as unreachable and asks again next time", async () => {
    backend.on("POST /api/demo/access-check", problemReply("internal", 500));
    const res = await proxy(fakeRequest("http://localhost:3000/", withCookie(valid)));
    expect(gateFlag(res)).toBe("unreachable");
    backend.on("POST /api/demo/access-check", { status: 204 });
    const later = await proxy(fakeRequest("http://localhost:3000/", withCookie(valid)));
    expect(rewrittenTo(later)).toBe("/root");
  });

  it("still shows the plain gate when the backend says no", async () => {
    const res = await proxy(fakeRequest("http://localhost:3000/", withCookie(token())));
    expect(gateFlag(res)).toBe("1");
  });

  it("ignores a gate flag the visitor sends", async () => {
    const res = await proxy(
      fakeRequest("http://localhost:3000/", { headers: { cookie: `__Host-wg_access=${valid}`, "x-wg-gate": "1" } }),
    );
    expect(rewrittenTo(res)).toBe("/root");
    expect(gateFlag(res)).toBeNull();
  });

  it("lets the Live Link and hop links through without a cookie", async () => {
    const live = await proxy(fakeRequest("http://localhost:3000/enter/some-code"));
    expect(rewrittenTo(live)).toBe("/root/enter/some-code");
    for (const host of ["localhost:3000", "club.localhost:3000", "admin.localhost:3000"]) {
      const hop = await proxy(fakeRequest(`http://${host}/enter/hop?t=abc`));
      expect(rewrittenTo(hop)).toMatch(/^\/(root|club|admin)\/enter\/hop\?t=abc$/);
      expect(gateFlag(hop)).toBeNull();
    }
  });

  it("gates every other /enter address, which would otherwise show a page", async () => {
    for (const url of [
      "http://club.localhost:3000/enter/some-code",
      "http://localhost:3000/enter/some/code",
      "http://localhost:3000/enter",
    ]) {
      expect(rewrittenTo(await proxy(fakeRequest(url))), url).toBe("/gate");
    }
  });

  it("still forwards /api calls, which the backend gates itself", async () => {
    backend.on("GET /api/demo/personas", problemReply("forbidden", 403));
    const res = await proxy(fakeRequest("http://localhost:3000/api/demo/personas?site=admin"));
    expect(res.status).toBe(403);
    expect(backend.callsTo("GET /api/demo/personas")).toHaveLength(1);
    expect(backend.callsTo("POST /api/demo/access-check")).toHaveLength(0);
  });

  it("isn't there with Demo Mode off", async () => {
    setTestEnv({ BACKEND_URL: backend.url, DEMO_MODE: "false" });
    const res = await proxy(fakeRequest("http://club.localhost:3000/sign-in"));
    expect(rewrittenTo(res)).toBe("/club/sign-in");
    expect(gateFlag(res)).toBeNull();
    expect(backend.calls).toHaveLength(0);
  });
});
