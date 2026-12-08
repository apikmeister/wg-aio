import { beforeAll, expect } from "vitest";
import type { Deps } from "../src/app.js";
import type { DemoConfig } from "../src/config.js";
import { authApp, freshIp, sessionCookie } from "./auth-support.js";
import type { AuthApp } from "./auth-support.js";

type Pg = Parameters<typeof authApp>[0];
type Site = "root" | "club" | "admin";

export const DEMO: DemoConfig = {
  accessCode: "test-access-code-one",
  personaPassword: "demo persona password",
  resetDatabaseUrl: "postgres://unused",
};

export const demoApp = (pg: Pg, demo: Partial<DemoConfig> = {}, extraDeps?: (d: Deps) => Partial<Deps>) =>
  authApp(pg, { demoMode: true, demo: { ...DEMO, ...demo } }, extraDeps);

export function accessCookie(res: Response) {
  const header = res.headers.get("set-cookie") ?? "";
  const m = /__Host-wg_access=([^;]*)/.exec(header);
  return m?.[1] ? `__Host-wg_access=${m[1]}` : undefined;
}

// enters the Access Code on a site and returns that site's access cookie
export async function enter(t: AuthApp, site: Site = "root", code = DEMO.accessCode) {
  const res = await t.post(site, "/api/demo/enter", { body: { code }, ip: freshIp() });
  if (res.status !== 204) throw new Error(`enter failed: ${res.status}`);
  return accessCookie(res)!;
}

export const both = (...cookies: (string | undefined)[]) => cookies.filter(Boolean).join("; ");

// pass the admin access cookie when the app isn't gated
export async function personaSession(t: AuthApp, key: string, access?: string) {
  const res = await t.post("admin", "/api/admin/auth/sign-in", {
    body: { identifier: `${key}@example.test`, password: DEMO.personaPassword },
    cookie: access,
    ip: freshIp(),
  });
  expect(res.status, key).toBe(200);
  return sessionCookie(res)!;
}

// a Demo Mode app whose every call carries that site's access cookie, so the plain sign-in helpers work behind the gate
export function gatedApp(pg: Pg, extraDeps?: (d: Deps) => Partial<Deps>): AuthApp {
  const raw = demoApp(pg, {}, extraDeps);
  const access = {} as Record<Site, string>;
  beforeAll(async () => {
    for (const site of ["root", "club", "admin"] as const) access[site] = await enter(raw, site);
  });
  type Call = AuthApp["post"];
  const gated =
    (call: Call): Call =>
    (site, path, opts = {}) =>
      call(site, path, { ...opts, cookie: both(access[site], opts.cookie) });
  return { ...raw, post: gated(raw.post), put: gated(raw.put), patch: gated(raw.patch), get: gated(raw.get) };
}
