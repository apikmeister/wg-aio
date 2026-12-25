import { ALL_CACHE_TAGS, cacheTag, LANGUAGES } from "@wg/contract";
import type { CACHE_DATA_SETS } from "@wg/contract";
import type { Context } from "hono";

export type DataSet = (typeof CACHE_DATA_SETS)[number];

export type CacheRefresher = { refreshAll(): Promise<void>; refresh(sets: DataSet[]): Promise<void> };

const TIMEOUT_MS = 5_000;

// a failed refresh only leaves the public pages stale for a while, so it never fails the caller
export function createCacheRefresher(opts: { webUrl: string; key: string }): CacheRefresher {
  const url = new URL("/_internal/revalidate", opts.webUrl);
  const send = async (tags: string[]) => {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { authorization: `Bearer ${opts.key}`, "content-type": "application/json" },
        body: JSON.stringify({ tags }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await res.body?.cancel();
      if (!res.ok) console.error(`cache refresh failed: HTTP ${res.status}`);
    } catch (err) {
      console.error(`cache refresh failed: ${err instanceof Error ? err.name : "unknown error"}`);
    }
  };
  return {
    refreshAll: () => send(ALL_CACHE_TAGS),
    refresh: (sets) => send(sets.flatMap((set) => LANGUAGES.map((language) => cacheTag(set, language)))),
  };
}

// the write is already saved, so the answer doesn't wait for the public pages to catch up
export function refreshAfterAnswer(c: Context, refresh: Promise<void>) {
  try {
    c.executionCtx.waitUntil(refresh);
  } catch {
    // no execution context on Node, where the refresh carries on by itself
  }
}
