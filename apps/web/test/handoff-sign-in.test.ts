import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { requireMe } from "@/lib/server/backend";
import { safeReturnTo } from "@/lib/return-to";
import { setTestEnv } from "./support/env";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";

const request = vi.hoisted(() => ({ headers: new Map<string, string>() }));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (name: string) => request.headers.get(name) ?? null }),
  cookies: async () => ({ get: () => undefined, has: () => false }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));

const HANDOFF = "/book?size=M&branch=chr&services=fine_polish,ceramic_coating&total=1";

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
}, 60_000);
afterAll(() => backend.close());

beforeEach(() => {
  setTestEnv({ BACKEND_URL: backend.url });
  backend.reset();
  backend.on("GET /api/club/auth/me", problemReply("unauthorized", 401));
  request.headers = new Map([
    ["x-wg-site", "club"],
    ["x-wg-client-ip", "203.0.113.7"],
  ]);
});

const visit = (path: string) => {
  request.headers.set("x-wg-path", path);
  return requireMe("club");
};

describe("a signed-out hand-off from the public site", () => {
  it("goes to sign-in carrying the page and its whole query", async () => {
    await expect(visit(HANDOFF)).rejects.toThrow(`redirect /sign-in?next=${encodeURIComponent(HANDOFF)}`);
  });

  it("drops a path that would leave the site", async () => {
    for (const path of ["//evil.example/book", "/\\evil.example", "/.//evil.example", "https://evil.example/"]) {
      await expect(visit(path), path).rejects.toThrow(/^redirect \/sign-in$/);
    }
  });
});

describe("the page to return to", () => {
  it("keeps a page on this site with its query", () => {
    expect(safeReturnTo(HANDOFF)).toBe(HANDOFF);
    expect(safeReturnTo("/pay/0b5e3f4a-1111-4111-8111-111111111111")).toBe("/pay/0b5e3f4a-1111-4111-8111-111111111111");
  });

  it("refuses anything else, and doesn't loop back to sign-in", () => {
    for (const value of [
      "https://evil.example/book",
      "//evil.example",
      "/\\evil.example",
      "/.//evil.example",
      "/%2e//evil.example",
      "javascript:alert(1)",
      "book",
      "/\tevil",
      "/sign-in?next=/book",
      "/api/club/auth/me",
      "/",
      ["/book"],
      undefined,
    ]) {
      expect(safeReturnTo(value), String(value)).toBeNull();
    }
  });
});
