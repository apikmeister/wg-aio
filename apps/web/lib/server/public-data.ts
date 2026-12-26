import "server-only";
import { unstable_cache } from "next/cache";
import { cacheTag } from "@wg/contract";
import type { CACHE_DATA_SETS } from "@wg/contract";
import type { serverApi } from "@/lib/server/api";
import { backendFor } from "@/lib/server/backend";
import type { Loaded } from "@/lib/public-site";
import type { Locale } from "@/lib/prefs";

type DataSet = (typeof CACHE_DATA_SETS)[number];
type Api = ReturnType<typeof serverApi>;
type Answer<T> = { data?: T; error?: unknown };

// a failed read is thrown so the cache never keeps it
class Unread extends Error {
  constructor(readonly problem: unknown) {
    super("public read failed");
  }
}

const backend = () => backendFor("root", { accessOnly: true });

async function read<T>(api: Api, call: (api: Api) => Promise<Answer<T>>): Promise<T> {
  const answer: Answer<T> = await call(api).catch(() => ({ error: { type: "/problems/bad-gateway" } }));
  if (answer.data === undefined) throw new Unread(answer.error ?? {});
  return answer.data;
}

function settle<T>(work: Promise<T>): Promise<Loaded<T>> {
  return work.then(
    (data) => ({ data }),
    (err: unknown) => {
      if (err instanceof Unread) return { problem: err.problem };
      throw err;
    },
  );
}

// the same for every visitor, so kept until the backend says it changed
async function cached<T>(name: string, sets: DataSet[], locale: Locale, call: (api: Api) => Promise<Answer<T>>) {
  const api = await backend();
  const tags = sets.map((set) => cacheTag(set, locale));
  return settle(unstable_cache(() => read(api, call), ["public", name, locale], { tags })());
}

export const loadCatalogue = (locale: Locale) =>
  cached("catalogue", ["prices"], locale, (api) => api.GET("/api/public/catalogue"));

export const loadBranches = (locale: Locale) =>
  cached("branches", ["branches", "closed-dates"], locale, (api) => api.GET("/api/public/branches"));

export const loadListings = (locale: Locale) =>
  cached("listings", ["listings"], locale, (api) => api.GET("/api/public/listings"));

// one published car, refreshed along with the list
export const loadListing = (locale: Locale, id: string) =>
  cached(`listing:${id}`, ["listings"], locale, (api) =>
    api.GET("/api/public/listings/{id}", { params: { path: { id } } }),
  );

export const loadBookingTerms = (locale: Locale) =>
  cached("booking-terms", ["booking-terms"], locale, (api) => api.GET("/api/public/booking-terms"));

export const loadPoints = (locale: Locale) =>
  cached("points", ["points"], locale, (api) => api.GET("/api/public/points"));

// never cached: "Open now" has to follow the Demo Clock
export const loadClock = async () => settle(read(await backend(), (api) => api.GET("/api/public/clock")));
