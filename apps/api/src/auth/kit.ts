import type { Context } from "hono";
import type { AppEnv, Deps } from "../app.js";
import type { Config } from "../config.js";
import { createLimiter } from "./limits.js";
import { keyed } from "./tokens.js";

export function createAuthKit(config: Config, deps: Deps) {
  return {
    config,
    ...deps,
    limiter: createLimiter(deps.db),
    // the phone, email or IP never sits in the table in the clear
    bucket: (name: string, value: string) => `${name}:${keyed(config.authSecret, value).toString("hex")}`,
    ipHash: (c: Context<AppEnv>) => {
      const ip = c.get("clientIp");
      return ip ? keyed(config.ipHashSalt, ip).toString("hex") : null;
    },
    auditCtx: (c: Context<AppEnv>) => ({ clientIp: c.get("clientIp") }),
  };
}

export type AuthKit = ReturnType<typeof createAuthKit>;
