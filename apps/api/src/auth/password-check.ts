import type { Context } from "hono";
import type { AppEnv } from "../app.js";
import { problem } from "../http/problem.js";
import type { AuthKit } from "./kit.js";
import { REAUTH } from "./limits.js";
import type { Check } from "./limits.js";
import type { LoginRow } from "./logins.js";
import { burnPasswordCheck, verifyPassword } from "./password.js";

export type PasswordCheck = { result: "ok" } | { result: "wrong" } | { result: "locked"; retryAfterSeconds: number };

// a signed-in person proving it's still them; every caller shares the one lock
export async function checkOwnPassword(
  kit: AuthKit,
  c: Context<AppEnv>,
  row: LoginRow,
  password: string,
  failedAction: "auth.reauth_failed" | "auth.password_change_failed",
): Promise<PasswordCheck> {
  const { limiter, bucket, audit, auditCtx, clock } = kit;
  const now = clock.realNow();
  const check: Check = [bucket("reauth:login", row.id), REAUTH];
  const wait = await limiter.waitFor([check], now);
  if (wait > 0) return { result: "locked", retryAfterSeconds: wait };

  const ok = row.passwordHash
    ? await verifyPassword(row.passwordHash, password)
    : (await burnPasswordCheck(password), false);
  if (ok) {
    await limiter.clear(check[0]!);
    return { result: "ok" };
  }

  const [tries] = await limiter.hitAll([check], now);
  const site = c.get("auth").site;
  const entry =
    site === "admin"
      ? { actorLoginId: row.id, branchId: row.staffBranchId }
      : { actorLoginId: row.id, customerId: row.customerId };
  await audit.write({ ...entry, action: failedAction }, auditCtx(c));
  if (tries === REAUTH.limit) {
    await audit.write({ ...entry, action: "auth.locked", after: { site, scope: "password" } }, auditCtx(c));
  }
  return { result: "wrong" };
}

// undefined once the password re-entered in this call is right, otherwise the refusal to send
export async function refusePassword(kit: AuthKit, c: Context<AppEnv>, password: string | undefined) {
  if (password === undefined) return problem(c, 403, "reauth-required");
  const checked = await checkOwnPassword(kit, c, c.get("auth").login, password, "auth.reauth_failed");
  if (checked.result === "locked") return problem(c, 429, "locked", { retryAfterSeconds: checked.retryAfterSeconds });
  return checked.result === "wrong" ? problem(c, 403, "wrong-password") : undefined;
}
