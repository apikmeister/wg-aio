import type { Context } from "hono";
import type { AppEnv } from "../app.js";
import { problem } from "../http/problem.js";
import { HOUR, MINUTE } from "../time.js";
import type { AuthKit } from "./kit.js";
import type { Check, Rule } from "./limits.js";

export const OTP_RESEND: Rule = { limit: 1, windowMs: MINUTE };
const OTP_PHONE: Rule = { limit: 5, windowMs: HOUR };
const OTP_IP: Rule = { limit: 20, windowMs: HOUR };

// a phone gets a code at most once a minute and 5 times an hour, whatever the code is for
export async function refuseOtp(kit: AuthKit, c: Context<AppEnv>, phone: string, now: Date) {
  const { limiter, bucket } = kit;
  const ip = c.get("clientIp");
  const resend: Check = [bucket("otp:resend", phone), OTP_RESEND];
  const quota: Check[] = [
    [bucket("otp:phone", phone), OTP_PHONE],
    [ip && bucket("otp:ip", ip), OTP_IP],
  ];

  const tooSoon = await limiter.waitFor([resend], now);
  if (tooSoon > 0) return problem(c, 429, "too-soon", { retryAfterSeconds: tooSoon });
  const wait = await limiter.waitFor(quota, now);
  if (wait > 0) return problem(c, 429, "too-many-requests", { retryAfterSeconds: wait });
  await limiter.hitAll([resend, ...quota], now);
  return undefined;
}
