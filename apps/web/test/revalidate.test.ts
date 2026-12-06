import { beforeEach, describe, expect, it, vi } from "vitest";
import { setTestEnv, CACHE_REFRESH_KEY } from "./support/env";

const revalidateTag = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidateTag }));

const { POST } = await import("@/app/%5Finternal/revalidate/route");

const NEXT_KEY = "next-cache-key-0123456789abcdefghijklmn";

beforeEach(() => {
  setTestEnv({ CACHE_REFRESH_KEY_NEXT: NEXT_KEY });
  revalidateTag.mockReset();
});

const call = (authorization?: string, body: unknown = { tags: ["prices:en"] }) =>
  POST(
    new Request("http://web:3000/_internal/revalidate", {
      method: "POST",
      headers: { "content-type": "application/json", ...(authorization ? { authorization } : {}) },
      body: JSON.stringify(body),
    }),
  );

describe("POST /_internal/revalidate", () => {
  const refused: [string, string | undefined][] = [
    ["no key", undefined],
    ["a wrong key", "Bearer wrong-key-0123456789abcdefghijklmnopq"],
    ["a short wrong key", "Bearer x"],
    ["an empty key", "Bearer "],
    ["the right key in another scheme", `Basic ${CACHE_REFRESH_KEY}`],
    ["the right key with junk after it", `Bearer ${CACHE_REFRESH_KEY}x`],
  ];

  for (const [what, authorization] of refused) {
    it(`answers 401 with no detail to ${what}`, async () => {
      const res = await call(authorization);
      expect(res.status).toBe(401);
      expect(await res.text()).toBe("");
      expect(revalidateTag).not.toHaveBeenCalled();
    });
  }

  it("refreshes each tag straight away for the current key", async () => {
    const res = await call(`Bearer ${CACHE_REFRESH_KEY}`, { tags: ["prices:en", "branches:ms"] });
    expect(res.status).toBe(200);
    expect(revalidateTag.mock.calls).toEqual([
      ["prices:en", { expire: 0 }],
      ["branches:ms", { expire: 0 }],
    ]);
  });

  it("accepts the next key during a rotation", async () => {
    const res = await call(`Bearer ${NEXT_KEY}`);
    expect(res.status).toBe(200);
  });

  it("refuses a body that isn't a tag list", async () => {
    const res = await call(`Bearer ${CACHE_REFRESH_KEY}`, { tags: "prices" });
    expect(res.status).toBe(400);
    expect(revalidateTag).not.toHaveBeenCalled();
  });
});
