import { SITES } from "@wg/contract";
import { z } from "zod";

export type Site = (typeof SITES)[number];
export const isSite = (value: unknown): value is Site => SITES.includes(value as Site);

export type KeyPair = { current: string; next?: string | undefined };

export type Config = {
  apiKey: KeyPair;
  schedulerKey: KeyPair;
  origins: Record<Site, string>;
  demoMode: boolean;
  databaseUrl: string;
  ipHashSalt: string;
  // keys sign-in code hashes and rate-limit names; kept apart from the IP salt
  authSecret: string;
};

const key = z.string().min(32);
const optionalKey = z.preprocess((v) => (v === "" ? undefined : v), key.optional());
const origin = z.url().transform((u) => new URL(u).origin);

const Env = z.object({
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
});

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    // names only, never values
    const bad = [...new Set(parsed.error.issues.map((i) => i.path.join(".")))].join(", ");
    throw new Error(`Bad or missing settings: ${bad}`);
  }
  const e = parsed.data;
  return {
    apiKey: { current: e.API_KEY, next: e.API_KEY_NEXT },
    schedulerKey: { current: e.SCHEDULER_KEY, next: e.SCHEDULER_KEY_NEXT },
    origins: { root: e.ORIGIN_ROOT, club: e.ORIGIN_CLUB, admin: e.ORIGIN_ADMIN },
    demoMode: e.DEMO_MODE === "true",
    databaseUrl: e.DATABASE_URL,
    ipHashSalt: e.IP_HASH_SALT,
    authSecret: e.AUTH_SECRET,
  };
}
