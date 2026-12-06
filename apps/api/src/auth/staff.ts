import { eq, or } from "drizzle-orm";
import type { AuditWriter } from "../audit.js";
import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import { authToken, login } from "../db/schema/index.js";
import type { Outbox } from "../messages/outbox.js";
import { render } from "../messages/templates.js";
import { HOUR } from "../time.js";
import { byIdentifier } from "./logins.js";
import type { LoginRow } from "./logins.js";
import { can } from "./permissions.js";
import type { Login as Actor } from "./permissions.js";
import { recentlyReauthed, revokeSessions, toRole } from "./sessions.js";
import { newToken, sha256 } from "./tokens.js";

type StaffRole = NonNullable<LoginRow["staffRole"]>;
type Placement = { role: StaffRole; branchId: string | null };
export type ActingStaff = { actor: Actor; reauthAt: Date | null; clientIp?: string | undefined };

type Refusal = { ok: false; reason: "forbidden" | "reauth-required" | "already-staff" | "conflict" | "not-found" };
const refuse = (reason: Refusal["reason"]): Refusal => ({ ok: false, reason });

const INVITE_TTL_MS = 72 * HOUR;
const BRANCH_ROLES = new Set<StaffRole>(["branch_manager", "front_desk", "detailer"]);

function mayManage(actor: Actor, p: Placement) {
  if (BRANCH_ROLES.has(p.role) !== (p.branchId !== null)) return false;
  return can(actor, "staff.manage", { staffRole: toRole(p.role), ...(p.branchId ? { branchId: p.branchId } : {}) }).ok;
}

export function createStaffService(deps: {
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  outbox: Outbox;
  adminOrigin: string;
}) {
  const { db, clock, audit, outbox } = deps;

  async function managedTarget(by: ActingStaff, loginId: string) {
    const [target] = await db.select().from(login).where(eq(login.id, loginId));
    if (!target?.staffRole) return refuse("not-found");
    if (target.id === by.actor.id) return refuse("forbidden");
    if (!mayManage(by.actor, { role: target.staffRole, branchId: target.staffBranchId })) return refuse("forbidden");
    return { ok: true as const, target };
  }

  return {
    async invite(
      by: ActingStaff,
      input: Placement & {
        displayName: string;
        email?: string;
        phone?: string;
        language: LoginRow["uiLanguage"];
      },
    ): Promise<{ ok: true; loginId: string } | Refusal> {
      if (!mayManage(by.actor, input)) return refuse("forbidden");
      const { email, phone } = input;
      if (!email && !phone) return refuse("conflict");

      const matches = await db
        .select()
        .from(login)
        .where(or(email ? byIdentifier(email) : undefined, phone ? byIdentifier(phone) : undefined));
      if (matches.length > 1) return refuse("conflict");
      const existing = matches[0];
      if (existing?.staffRole) return refuse("already-staff");

      const now = clock.realNow();
      const token = newToken();
      const placement = {
        staffRole: input.role,
        staffBranchId: input.branchId,
        staffDisplayName: input.displayName,
        staffActive: true,
      };
      const row = await db.transaction(async (tx) => {
        const [saved] = existing
          ? await tx
              .update(login)
              .set({ ...placement, ...(email && !existing.email ? { email } : {}) })
              .where(eq(login.id, existing.id))
              .returning()
          : await tx
              .insert(login)
              .values({ ...placement, email: email ?? null, phone: phone ?? null, uiLanguage: input.language })
              .returning();
        await tx.insert(authToken).values({
          tokenHash: sha256(token),
          kind: "staff_invite",
          loginId: saved!.id,
          expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
        });
        return saved!;
      });

      const link = `${deps.adminOrigin}/invite?t=${token}`;
      await outbox.send({
        channel: email ? "email" : "whatsapp",
        toAddress: (email ?? phone)!,
        toLoginId: row.id,
        toCustomerId: row.customerId,
        language: input.language,
        event: "auth.staff_invite",
        body: render("staffInvite", input.language, { link }),
      });
      await audit.write(
        {
          action: "staff.invited",
          actorLoginId: by.actor.id,
          targetType: "login",
          targetId: row.id,
          branchId: input.branchId,
          after: { role: input.role, branchId: input.branchId },
        },
        { clientIp: by.clientIp },
      );
      return { ok: true, loginId: row.id };
    },

    // ends every session the person has, so the new role applies from their next sign-in
    async changeRole(by: ActingStaff, loginId: string, to: Placement): Promise<{ ok: true } | Refusal> {
      const found = await managedTarget(by, loginId);
      if (!found.ok) return found;
      if (!mayManage(by.actor, to)) return refuse("forbidden");
      const now = clock.realNow();
      if (!recentlyReauthed(by.reauthAt, now)) return refuse("reauth-required");

      const { target } = found;
      await db.transaction(async (tx) => {
        await tx.update(login).set({ staffRole: to.role, staffBranchId: to.branchId }).where(eq(login.id, target.id));
        await revokeSessions(tx, target.id, now);
      });
      await audit.write(
        {
          action: "staff.role_changed",
          actorLoginId: by.actor.id,
          targetType: "login",
          targetId: target.id,
          branchId: to.branchId ?? target.staffBranchId,
          before: { role: target.staffRole, branchId: target.staffBranchId },
          after: { role: to.role, branchId: to.branchId },
        },
        { clientIp: by.clientIp },
      );
      return { ok: true };
    },

    // Admin access ends; the Member App and past audit entries stay
    async deactivate(by: ActingStaff, loginId: string): Promise<{ ok: true } | Refusal> {
      const found = await managedTarget(by, loginId);
      if (!found.ok) return found;
      const { target } = found;
      const now = clock.realNow();
      await db.transaction(async (tx) => {
        await tx
          .update(login)
          .set({ staffRole: null, staffBranchId: null, staffActive: false })
          .where(eq(login.id, target.id));
        await revokeSessions(tx, target.id, now, { site: "admin" });
      });
      await audit.write(
        {
          action: "staff.deactivated",
          actorLoginId: by.actor.id,
          targetType: "login",
          targetId: target.id,
          branchId: target.staffBranchId,
          before: { role: target.staffRole, branchId: target.staffBranchId },
        },
        { clientIp: by.clientIp },
      );
      return { ok: true };
    },
  };
}
