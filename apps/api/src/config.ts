import { SITES } from "@wg/contract";
import { z } from "zod";

export type Site = (typeof SITES)[number];
export const isSite = (value: unknown): value is Site => SITES.includes(value as Site);

export type S3Settings = {
  // left out for AWS itself
  endpoint?: string | undefined;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
};

export type KeyPair = { current: string; next?: string | undefined };

export type DemoConfig = {
  accessCode: string;
  personaPassword: string;
  // the wg_demo_reset login, which may also truncate; used only while a reset runs
  resetDatabaseUrl: string;
};

export type Config = {
  apiKey: KeyPair;
  schedulerKey: KeyPair;
  origins: Record<Site, string>;
  demoMode: boolean;
  databaseUrl: string;
  ipHashSalt: string;
  // keys sign-in code hashes and rate-limit names; kept apart from the IP salt
  authSecret: string;
  webUrl: string;
  cacheRefreshKey: string;
  demo?: DemoConfig | undefined;
  s3: S3Settings;
};

const key = z.string().min(32);
const optionalKey = z.preprocess((v) => (v === "" ? undefined : v), key.optional());
const origin = z.url().transform((u) => new URL(u).origin);
const DEMO_SETTINGS = ["DEMO_ACCESS_CODE", "DEMO_PERSONA_PASSWORD", "DEMO_RESET_DATABASE_URL"] as const;

const Env = z
  .object({
    API_KEY: key,
    API_KEY_NEXT: optionalKey,
    SCHEDULER_KEY: key,
    SCHEDULER_KEY_NEXT: optionalKey,
    ORIGIN_ROOT: origin,
    ORIGIN_CLUB: origin,
    ORIGIN_ADMIN: origin,
    DEMO_MODE: z.enum(["true", "false"]).default("false"),
    DATABASE_URL: z.string().startsWith("postgres"),
    IP_HASH_SALT: z.string().min(32),
    AUTH_SECRET: z.string().min(32),
    WEB_URL: z.url().transform((u) => new URL(u).origin),
    CACHE_REFRESH_KEY: key,
    S3_ENDPOINT: z.preprocess((v) => (v === "" ? undefined : v), z.url().optional()),
    S3_REGION: z.string().min(1),
    S3_BUCKET: z.string().min(3),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    S3_FORCE_PATH_STYLE: z.enum(["true", "false"]).default("false"),
    DEMO_ACCESS_CODE: z.string().min(8).optional(),
    DEMO_PERSONA_PASSWORD: z.string().min(10).optional(),
    DEMO_RESET_DATABASE_URL: z.string().startsWith("postgres").optional(),
  })
  .superRefine((e, ctx) => {
    if (e.DEMO_MODE !== "true") return;
    for (const name of DEMO_SETTINGS) {
      if (!e[name]) ctx.addIssue({ code: "custom", path: [name], message: "required in Demo Mode" });
    }
  });

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    // names only, never values
    const bad = [...new Set(parsed.error.issues.map((i) => i.path.join(".")))].join(", ");
    throw new Error(`Bad or missing settings: ${bad}`);
  }
  const e = parsed.data;
  const demoMode = e.DEMO_MODE === "true";
  return {
    apiKey: { current: e.API_KEY, next: e.API_KEY_NEXT },
    schedulerKey: { current: e.SCHEDULER_KEY, next: e.SCHEDULER_KEY_NEXT },
    origins: { root: e.ORIGIN_ROOT, club: e.ORIGIN_CLUB, admin: e.ORIGIN_ADMIN },
    demoMode,
    databaseUrl: e.DATABASE_URL,
    ipHashSalt: e.IP_HASH_SALT,
    authSecret: e.AUTH_SECRET,
    webUrl: e.WEB_URL,
    cacheRefreshKey: e.CACHE_REFRESH_KEY,
    demo: demoMode
      ? {
          accessCode: e.DEMO_ACCESS_CODE!,
          personaPassword: e.DEMO_PERSONA_PASSWORD!,
          resetDatabaseUrl: e.DEMO_RESET_DATABASE_URL!,
        }
      : undefined,
    s3: {
      endpoint: e.S3_ENDPOINT,
      region: e.S3_REGION,
      bucket: e.S3_BUCKET,
      accessKeyId: e.S3_ACCESS_KEY_ID,
      secretAccessKey: e.S3_SECRET_ACCESS_KEY,
      forcePathStyle: e.S3_FORCE_PATH_STYLE === "true",
    },
  };
}
