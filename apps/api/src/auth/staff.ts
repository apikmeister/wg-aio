import { and, asc, eq, isNotNull, isNull, or } from "drizzle-orm";
import type { AuditWriter } from "../audit.js";
import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import { authToken, branch, login } from "../db/schema/index.js";
import type { Outbox } from "../messages/outbox.js";
import { render } from "../messages/templates.js";
import { HOUR } from "../time.js";
import { byIdentifier } from "./logins.js";
import type { LoginRow } from "./logins.js";
import { can } from "./permissions.js";
import type { Login as Actor } from "./permissions.js";
import { sendResetLink } from "./recovery.js";
import { recentlyReauthed, revokeSessions, toRole } from "./sessions.js";
import { newToken, sha256 } from "./tokens.js";

type StaffRole = NonNullable<LoginRow["staffRole"]>;
type Placement = { role: StaffRole; branchId: string | null };
export type ActingStaff = { actor: Actor; reauthAt: Date | null; clientIp?: string | undefined };

export type Refusal = {
  ok: false;
  reason: "forbidden" | "reauth-required" | "already-staff" | "conflict" | "not-found" | "unknown-branch" | "no-branch";
};
const refuse = (reason: Refusal["reason"]): Refusal => ({ ok: false, reason });

const INVITE_TTL_MS = 72 * HOUR;
const BRANCH_ROLES = new Set<StaffRole>(["branch_manager", "front_desk", "detailer"]);

function mayManage(actor: Actor, p: Placement & { customerId?: string | null }) {
  if (BRANCH_ROLES.has(p.role) !== (p.branchId !== null)) return false;
  return can(actor, "staff.manage", {
    staffRole: toRole(p.role),
    ...(p.branchId ? { branchId: p.branchId } : {}),
    ...(p.customerId ? { customerId: p.customerId } : {}),
  }).ok;
}

// the database refused a duplicate phone or email
const isUniqueViolation = (e: unknown) =>
  ((e as { cause?: { code?: string } }).cause ?? (e as { code?: string })).code === "23505";
class Taken extends Error {}

// may this actor manage anyone at all
const managesStaff = (actor: Actor) =>
  can(actor, "staff.manage", { staffRole: "detailer", ...(actor.branchId ? { branchId: actor.branchId } : {}) }).ok;

export function createStaffService(deps: {
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  outbox: Outbox;
  adminOrigin: string;
}) {
  const { db, clock, audit, outbox } = deps;

  async function branchExists(branchId: string | null) {
    if (!branchId) return true;
    const [row] = await db.select({ id: branch.id }).from(branch).where(eq(branch.id, branchId));
    return !!row;
  }

  // lands only if nobody changed the person's role or Branch since the scope check
  async function updateTarget(
    target: LoginRow,
    set: Partial<LoginRow>,
    alongside: (tx: Pick<Db, "update">) => Promise<unknown>,
  ) {
    return db.transaction(async (tx) => {
      const rows = await tx
        .update(login)
        .set(set)
        .where(
          and(
            eq(login.id, target.id),
            target.staffRole ? eq(login.staffRole, target.staffRole) : isNull(login.staffRole),
            target.staffBranchId ? eq(login.staffBranchId, target.staffBranchId) : isNull(login.staffBranchId),
          ),
        )
        .returning({ id: login.id });
      if (rows.length === 0) return false;
      await alongside(tx);
      return true;
    });
  }

  async function managedTarget(by: ActingStaff, loginId: string) {
    const [target] = await db.select().from(login).where(eq(login.id, loginId));
    if (!target?.staffRole) return refuse("not-found");
    if (target.id === by.actor.id) return refuse("forbidden");
    const placement = { role: target.staffRole, branchId: target.staffBranchId, customerId: target.customerId };
    if (!mayManage(by.actor, placement)) return refuse("forbidden");
    return { ok: true as const, target };
  }

  return {
    async list(actor: Actor): Promise<{ ok: true; staff: LoginRow[] } | Refusal> {
      if (!managesStaff(actor)) return refuse("forbidden");
      const rows = await db
        .select()
        .from(login)
        .where(actor.branchId ? eq(login.staffBranchId, actor.branchId) : isNotNull(login.staffRole))
        .orderBy(asc(login.staffDisplayName), asc(login.id));
      const staff = rows.filter(
        (r) =>
          r.staffRole &&
          r.id !== actor.id &&
          mayManage(actor, { role: r.staffRole, branchId: r.staffBranchId, customerId: r.customerId }),
      );
      return { ok: true, staff };
    },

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
      if (existing?.disabledAt) return refuse("conflict");
      if (!(await branchExists(input.branchId))) return refuse("unknown-branch");

      const now = clock.realNow();
      const token = newToken();
      const placement = {
        staffRole: input.role,
        staffBranchId: input.branchId,
        staffDisplayName: input.displayName,
        staffActive: true,
      };
      // a parallel invite of the same person loses here: the role is already set, or the insert collides
      const row = await db
        .transaction(async (tx) => {
          const [saved] = existing
            ? await tx
                .update(login)
                .set({ ...placement, ...(email && !existing.email ? { email } : {}) })
                .where(and(eq(login.id, existing.id), isNull(login.staffRole)))
                .returning()
            : await tx
                .insert(login)
                .values({ ...placement, email: email ?? null, phone: phone ?? null, uiLanguage: input.language })
                .returning();
          if (!saved) throw new Taken();
          await tx.insert(authToken).values({
            tokenHash: sha256(token),
            kind: "staff_invite",
            loginId: saved.id,
            expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
          });
          return saved;
        })
        .catch((e: unknown) => {
          if (e instanceof Taken || isUniqueViolation(e)) return undefined;
          throw e;
        });
      if (!row) return refuse("already-staff");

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
      if (!(await branchExists(to.branchId))) return refuse("unknown-branch");
      const now = clock.realNow();
      if (!recentlyReauthed(by.reauthAt, now)) return refuse("reauth-required");

      const { target } = found;
      const changed = await updateTarget(target, { staffRole: to.role, staffBranchId: to.branchId }, (tx) =>
        revokeSessions(tx, target.id, now),
      );
      if (!changed) return refuse("conflict");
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

    // no sessions end: permissions are read from the Login on every request
    async changeBranch(by: ActingStaff, loginId: string, branchId: string): Promise<{ ok: true } | Refusal> {
      const found = await managedTarget(by, loginId);
      if (!found.ok) return found;
      const { target } = found;
      const role = target.staffRole!;
      if (!BRANCH_ROLES.has(role)) return refuse("no-branch");
      if (!mayManage(by.actor, { role, branchId })) return refuse("forbidden");
      if (!(await branchExists(branchId))) return refuse("unknown-branch");

      const moved = await updateTarget(target, { staffBranchId: branchId }, async () => {});
      if (!moved) return refuse("conflict");
      await audit.write(
        {
          action: "staff.branch_changed",
          actorLoginId: by.actor.id,
          targetType: "login",
          targetId: target.id,
          branchId,
          before: { role, branchId: target.staffBranchId },
          after: { role, branchId },
        },
        { clientIp: by.clientIp },
      );
      return { ok: true };
    },

    // a forced reset is a password change: the old one stops now and every session ends
    async forcePasswordReset(by: ActingStaff, loginId: string): Promise<{ ok: true } | Refusal> {
      const found = await managedTarget(by, loginId);
      if (!found.ok) return found;
      const { target } = found;
      const now = clock.realNow();
      const done = await updateTarget(target, { passwordHash: null }, (tx) => revokeSessions(tx, target.id, now));
      if (!done) return refuse("conflict");

      const channel = target.email ? "email" : "whatsapp";
      await sendResetLink(deps, target, { channel, site: "admin", origin: deps.adminOrigin }, now);
      await audit.write(
        {
          action: "staff.password_reset_forced",
          actorLoginId: by.actor.id,
          targetType: "login",
          targetId: target.id,
          branchId: target.staffBranchId,
          after: { channel },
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
      const done = await updateTarget(
        target,
        { staffRole: null, staffBranchId: null, staffActive: false },
        async (tx) => {
          await revokeSessions(tx, target.id, now, { site: "admin" });
          await tx
            .update(authToken)
            .set({ consumedAt: now })
            .where(
              and(eq(authToken.loginId, target.id), eq(authToken.kind, "staff_invite"), isNull(authToken.consumedAt)),
            );
        },
      );
      if (!done) return refuse("conflict");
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
