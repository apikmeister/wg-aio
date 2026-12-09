import "server-only";
import { unstable_cache } from "next/cache";
import { cookies, headers } from "next/headers";
import type { CACHE_DATA_SETS } from "@wg/contract";
import { ACCESS_COOKIE } from "@/lib/server/access";
import { serverApi } from "@/lib/server/api";
import { serverEnv } from "@/lib/server/env";
import { CLIENT_IP_HEADER } from "@/lib/server/forward";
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

// in Demo Mode the backend wants the visitor's access cookie, even for public reads
async function backend() {
  const ip = (await headers()).get(CLIENT_IP_HEADER);
  if (!ip) throw new Error("page request without a client IP");
  const access = (await cookies()).get(ACCESS_COOKIE)?.value;
  return serverApi({ env: serverEnv(), site: "root", ip }, access ? `${ACCESS_COOKIE}=${access}` : null);
}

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
  const tags = sets.map((set) => `${set}:${locale}`);
  return settle(unstable_cache(() => read(api, call), ["public", name, locale], { tags })());
}

export const loadCatalogue = (locale: Locale) =>
  cached("catalogue", ["prices"], locale, (api) => api.GET("/api/public/catalogue"));

export const loadBranches = (locale: Locale) =>
  cached("branches", ["branches", "closed-dates"], locale, (api) => api.GET("/api/public/branches"));

export const loadListings = (locale: Locale) =>
  cached("listings", ["listings"], locale, (api) => api.GET("/api/public/listings"));

// never cached: "Open now" has to follow the Demo Clock
export const loadClock = async () => settle(read(await backend(), (api) => api.GET("/api/public/clock")));
