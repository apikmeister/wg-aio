import { and, asc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { BRANCH_ROLES, STAFF_ROLES } from "@wg/contract";
import type { AuditEntry, AuditWriter } from "../audit.js";
import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import { isUniqueViolation } from "../db/errors.js";
import { authToken, branch, login } from "../db/schema/index.js";
import { linkChannel } from "../messages/outbox.js";
import type { Outbox } from "../messages/outbox.js";
import { render } from "../messages/templates.js";
import { HOUR } from "../time.js";
import { byIdentifier } from "./logins.js";
import type { LoginRow } from "./logins.js";
import { can, holdsPermission } from "./permissions.js";
import type { Login as Actor } from "./permissions.js";
import { sendResetLink } from "./reset-links.js";
import { recentlyReauthed, revokeSessions, toRole } from "./sessions.js";
import { newToken, sha256 } from "./tokens.js";

type StaffRole = NonNullable<LoginRow["staffRole"]>;
type Placement = { role: StaffRole; branchId: string | null };
type Managed = Placement & { customerId?: string | null };
export type ActingStaff = { actor: Actor; reauthAt: Date | null; clientIp?: string | undefined };

export type Refusal = {
  ok: false;
  reason: "forbidden" | "reauth-required" | "already-staff" | "conflict" | "not-found" | "unknown-branch" | "no-branch";
};
const refuse = (reason: Refusal["reason"]): Refusal => ({ ok: false, reason });

const INVITE_TTL_MS = 72 * HOUR;
const isBranchRole = (role: StaffRole) => (BRANCH_ROLES as readonly StaffRole[]).includes(role);

function mayManage(actor: Actor, p: Managed) {
  if (isBranchRole(p.role) !== (p.branchId !== null)) return false;
  return can(actor, "staff.manage", {
    staffRole: toRole(p.role),
    ...(p.branchId ? { branchId: p.branchId } : {}),
    ...(p.customerId ? { customerId: p.customerId } : {}),
  }).ok;
}

class Taken extends Error {}

export const spendInvites = (db: Pick<Db, "update">, loginId: string, now: Date) =>
  db
    .update(authToken)
    .set({ consumedAt: now })
    .where(and(eq(authToken.loginId, loginId), eq(authToken.kind, "staff_invite"), isNull(authToken.consumedAt)));

const placementOf = (row: LoginRow): Managed | undefined =>
  row.staffRole ? { role: row.staffRole, branchId: row.staffBranchId, customerId: row.customerId } : undefined;

const isManaged = (actor: Actor, row: LoginRow) => {
  const placement = placementOf(row);
  return !!placement && row.id !== actor.id && mayManage(actor, placement);
};

export type StaffActions = { changeRole: boolean; changeBranch: boolean; resetPassword: boolean; deactivate: boolean };
export type Described = LoginRow & { invited: boolean; actions: StaffActions };
export type AssignableRole = { role: StaffRole; needsBranch: boolean };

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
  async function updateIfUnchanged(
    target: LoginRow,
    set: Partial<LoginRow>,
    alongside?: (tx: Pick<Db, "update" | "insert" | "select">) => Promise<unknown>,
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
      await alongside?.(tx);
      return true;
    });
  }

  async function managedTarget(by: ActingStaff, loginId: string) {
    const [target] = await db.select().from(login).where(eq(login.id, loginId));
    const placement = target && placementOf(target);
    if (!placement) return refuse("not-found");
    if (target.id === by.actor.id) return refuse("forbidden");
    if (!mayManage(by.actor, placement)) return refuse("forbidden");
    return { ok: true as const, target };
  }

  // what the actor may do, worked out with can() over every role and Branch
  async function powersOf(actor: Actor) {
    const branchIds = (await db.select({ id: branch.id }).from(branch)).map((b) => b.id);
    const placesFor = (role: StaffRole) => (isBranchRole(role) ? branchIds : [null]);
    const roles = STAFF_ROLES.filter((role) =>
      placesFor(role).some((branchId) => mayManage(actor, { role, branchId })),
    );
    return {
      assignableRoles: roles.map((role): AssignableRole => ({ role, needsBranch: isBranchRole(role) })),
      actionsOn: (p: Managed): StaffActions => ({
        changeRole: roles.some((r) => r !== p.role),
        changeBranch:
          isBranchRole(p.role) && branchIds.some((b) => b !== p.branchId && mayManage(actor, { ...p, branchId: b })),
        resetPassword: true,
        deactivate: true,
      }),
    };
  }

  // invited means an invite link is still unused, expired or not: they haven't taken up the role yet
  async function describe(actor: Actor, rows: LoginRow[]) {
    const powers = await powersOf(actor);
    const ids = rows.map((r) => r.id);
    const pending =
      ids.length === 0
        ? []
        : await db
            .selectDistinct({ loginId: authToken.loginId })
            .from(authToken)
            .where(
              and(inArray(authToken.loginId, ids), eq(authToken.kind, "staff_invite"), isNull(authToken.consumedAt)),
            );
    const invited = new Set(pending.map((p) => p.loginId));
    const staff = rows.map((r): Described => ({
      ...r,
      invited: invited.has(r.id),
      actions: powers.actionsOn(placementOf(r)!),
    }));
    return { staff, assignableRoles: powers.assignableRoles };
  }

  const auditOn = (
    by: ActingStaff,
    targetId: string,
    entry: Omit<AuditEntry, "actorLoginId" | "targetType" | "targetId">,
  ) => audit.write({ ...entry, actorLoginId: by.actor.id, targetType: "login", targetId }, { clientIp: by.clientIp });

  return {
    async list(actor: Actor): Promise<{ ok: true; staff: Described[]; assignableRoles: AssignableRole[] } | Refusal> {
      if (!holdsPermission(actor, "staff.manage")) return refuse("forbidden");
      const rows = await db
        .select()
        .from(login)
        .where(actor.branchId ? eq(login.staffBranchId, actor.branchId) : isNotNull(login.staffRole))
        .orderBy(asc(login.staffDisplayName), asc(login.id));
      return {
        ok: true,
        ...(await describe(
          actor,
          rows.filter((r) => isManaged(actor, r)),
        )),
      };
    },

    // anyone outside the actor's scope looks the same as a missing id
    async read(
      actor: Actor,
      loginId: string,
    ): Promise<{ ok: true; member: Described; assignableRoles: AssignableRole[] } | Refusal> {
      if (!holdsPermission(actor, "staff.manage")) return refuse("forbidden");
      const [row] = await db.select().from(login).where(eq(login.id, loginId));
      if (!row || !isManaged(actor, row)) return refuse("not-found");
      const { staff, assignableRoles } = await describe(actor, [row]);
      return { ok: true, member: staff[0]!, assignableRoles };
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
          // the database refused a duplicate phone or email
          if (e instanceof Taken || isUniqueViolation(e)) return undefined;
          throw e;
        });
      if (!row) return refuse("already-staff");

      const link = `${deps.adminOrigin}/invite?t=${token}`;
      await outbox.send({
        channel: linkChannel(email),
        toAddress: (email ?? phone)!,
        toLoginId: row.id,
        toCustomerId: row.customerId,
        language: input.language,
        event: "auth.staff_invite",
        body: render("staffInvite", input.language, { link }),
      });
      await auditOn(by, row.id, {
        action: "staff.invited",
        branchId: input.branchId,
        after: { role: input.role, branchId: input.branchId },
      });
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
      const changed = await updateIfUnchanged(target, { staffRole: to.role, staffBranchId: to.branchId }, (tx) =>
        revokeSessions(tx, target.id, now),
      );
      if (!changed) return refuse("conflict");
      await auditOn(by, target.id, {
        action: "staff.role_changed",
        branchId: to.branchId ?? target.staffBranchId,
        before: { role: target.staffRole, branchId: target.staffBranchId },
        after: { role: to.role, branchId: to.branchId },
      });
      return { ok: true };
    },

    // no sessions end: permissions are read from the Login on every request
    async changeBranch(by: ActingStaff, loginId: string, branchId: string): Promise<{ ok: true } | Refusal> {
      const found = await managedTarget(by, loginId);
      if (!found.ok) return found;
      const { target } = found;
      const role = target.staffRole!;
      if (!isBranchRole(role)) return refuse("no-branch");
      if (!mayManage(by.actor, { role, branchId })) return refuse("forbidden");
      if (!(await branchExists(branchId))) return refuse("unknown-branch");

      const moved = await updateIfUnchanged(target, { staffBranchId: branchId });
      if (!moved) return refuse("conflict");
      await auditOn(by, target.id, {
        action: "staff.branch_changed",
        branchId,
        before: { role, branchId: target.staffBranchId },
        after: { role, branchId },
      });
      return { ok: true };
    },

    // a forced reset is a password change: the old one stops now and every session ends
    async forcePasswordReset(by: ActingStaff, loginId: string): Promise<{ ok: true } | Refusal> {
      const found = await managedTarget(by, loginId);
      if (!found.ok) return found;
      const { target } = found;
      const now = clock.realNow();
      const channel = linkChannel(target.email);
      const done = await updateIfUnchanged(target, { passwordHash: null }, async (tx) => {
        await revokeSessions(tx, target.id, now);
        await sendResetLink({ db: tx, outbox }, target, { channel, site: "admin", origin: deps.adminOrigin }, now);
      });
      if (!done) return refuse("conflict");
      await auditOn(by, target.id, {
        action: "staff.password_reset_forced",
        branchId: target.staffBranchId,
        after: { channel },
      });
      return { ok: true };
    },

    // Admin access ends; the Member App and past audit entries stay
    async deactivate(by: ActingStaff, loginId: string): Promise<{ ok: true } | Refusal> {
      const found = await managedTarget(by, loginId);
      if (!found.ok) return found;
      const { target } = found;
      const now = clock.realNow();
      const done = await updateIfUnchanged(
        target,
        { staffRole: null, staffBranchId: null, staffActive: false },
        async (tx) => {
          await revokeSessions(tx, target.id, now, { site: "admin" });
          await spendInvites(tx, target.id, now);
        },
      );
      if (!done) return refuse("conflict");
      await auditOn(by, target.id, {
        action: "staff.deactivated",
        branchId: target.staffBranchId,
        before: { role: target.staffRole, branchId: target.staffBranchId },
      });
      return { ok: true };
    },
  };
}
