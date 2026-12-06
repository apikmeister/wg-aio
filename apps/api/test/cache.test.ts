import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ALL_CACHE_TAGS } from "@wg/contract";
import { createCacheRefresher } from "../src/cache.js";
import { startFakeWeb } from "./fake-web.js";

const KEY = "cache-key-cache-key-cache-key-cache-key";
let web: Awaited<ReturnType<typeof startFakeWeb>>;

beforeAll(async () => {
  web = await startFakeWeb();
});
afterAll(() => web.stop());

describe("refreshing the web's cache", () => {
  it("asks apps/web to revalidate every tag, with the cache-refresh key", async () => {
    await createCacheRefresher({ webUrl: web.url, key: KEY }).refreshAll();
    expect(web.calls.at(-1)).toEqual({
      method: "POST",
      path: "/_internal/revalidate",
      authorization: `Bearer ${KEY}`,
      body: { tags: ALL_CACHE_TAGS },
    });
    expect(ALL_CACHE_TAGS).toContain("prices:zh-CN");
  });

  it("never throws, and logs a failure without the key", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      web.answerWith(500);
      await expect(createCacheRefresher({ webUrl: web.url, key: KEY }).refreshAll()).resolves.toBeUndefined();
      await expect(
        createCacheRefresher({ webUrl: "http://127.0.0.1:1", key: KEY }).refreshAll(),
      ).resolves.toBeUndefined();
      expect(logged).toHaveBeenCalledTimes(2);
      expect(logged.mock.calls[0]).toEqual(["cache refresh failed: HTTP 500"]);
      expect(JSON.stringify(logged.mock.calls)).not.toContain(KEY);
    } finally {
      web.answerWith(200);
      logged.mockRestore();
    }
  });
});
