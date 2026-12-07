import "server-only";
import { z } from "zod";
import type { Site } from "@/lib/site";

const key = z.string().min(32);
const optionalKey = z.preprocess((v) => (v === "" ? undefined : v), key.optional());
const origin = z.url().transform((u) => new URL(u).origin);

const Env = z
  .object({
    NODE_ENV: z.string().optional(),
    BACKEND_URL: z.url().transform((u) => new URL(u).origin),
    API_KEY: key,
    CACHE_REFRESH_KEY: key,
    CACHE_REFRESH_KEY_NEXT: optionalKey,
    ORIGIN_ROOT: origin,
    ORIGIN_CLUB: origin,
    ORIGIN_ADMIN: origin,
    // where the browser uploads photos and loads their links
    STORAGE_ORIGIN: z.preprocess((v) => (v === "" ? undefined : v), origin.optional()),
    DEMO_MODE: z.enum(["true", "false"]).default("false"),
    TRUSTED_PROXY_HOPS: z
      .string()
      .regex(/^[1-9]\d*$/)
      .transform(Number),
  })
  .superRefine((e, ctx) => {
    if (e.NODE_ENV === "production" && !e.STORAGE_ORIGIN) {
      ctx.addIssue({ code: "custom", path: ["STORAGE_ORIGIN"], message: "required in production" });
    }
  });

export type ServerEnv = {
  backendUrl: string;
  apiKey: string;
  cacheRefreshKeys: { current: string; next?: string | undefined };
  origins: Record<Site, string>;
  demoMode: boolean;
  trustedProxyHops: number;
  storageOrigin?: string | undefined;
};

export function serverEnv(): ServerEnv {
  const parsed = Env.safeParse(process.env);
  if (!parsed.success) {
    // names only, never values
    const named = parsed.error.issues.map((i) => i.path.join(".") + (i.code === "custom" ? ` (${i.message})` : ""));
    const bad = [...new Set(named)].join(", ");
    throw new Error(`Bad or missing settings: ${bad}`);
  }
  const e = parsed.data;
  return {
    backendUrl: e.BACKEND_URL,
    apiKey: e.API_KEY,
    cacheRefreshKeys: { current: e.CACHE_REFRESH_KEY, next: e.CACHE_REFRESH_KEY_NEXT },
    origins: { root: e.ORIGIN_ROOT, club: e.ORIGIN_CLUB, admin: e.ORIGIN_ADMIN },
    demoMode: e.DEMO_MODE === "true",
    trustedProxyHops: e.TRUSTED_PROXY_HOPS,
    storageOrigin: e.STORAGE_ORIGIN,
  };
}

// the Dev Inbox exists only in Demo Mode
export const devInboxHref = (env: ServerEnv) => (env.demoMode ? `${env.origins.root}/demo/inbox` : null);

export function siteForHost(host: string | null, origins: Record<Site, string>): Site | null {
  if (!host) return null;
  const wanted = host.toLowerCase();
  for (const [site, o] of Object.entries(origins) as [Site, string][]) {
    if (new URL(o).host === wanted) return site;
  }
  return null;
}
