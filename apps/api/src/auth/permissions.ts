import { ADJUSTMENT_LIMIT } from "@wg/contract";
import type { RefundKind } from "@wg/contract";

// a Customer acts only on the Member App, on their own records
export type Role = "owner" | "branchManager" | "frontDesk" | "detailer" | "sales" | "customer";

export type Login = {
  id: string;
  role: Role;
  branchId: string | null;
  customerId: string | null;
};

export type Target = {
  branchId?: string;
  customerId?: string;
  isToday?: boolean;
  assignedDetailerId?: string;
  jobStage?: "checkIn" | "inProgress" | "qc" | "ready" | "collected";
  staffRole?: Role;
  refundOf?: RefundKind;
  report?: "todaysTakings" | "revenue" | "mySales" | (string & {});
  setting?: "closed_dates" | (string & {});
  amount?: number;
};

export type Decision =
  { ok: false } | { ok: true; needs?: "managerPin" | "ownerApproval"; view?: "full" | "limited"; todayOnly?: true };

type Rule = (login: Login, target: Target) => Decision;

const yes: Decision = { ok: true };
const no: Decision = { ok: false };
const allow = (cond: boolean): Decision => (cond ? yes : no);
const full: Decision = { ok: true, view: "full" };
const ownBranch = (login: Login, target: Target) => !!login.branchId && target.branchId === login.branchId;

const anyBranch: Rule = () => yes;
const own: Rule = (l, t) => allow(ownBranch(l, t));
const assigned: Rule = (l, t) => allow(ownBranch(l, t) && t.assignedDetailerId === l.id);
const withPin: Rule = () => ({ ok: true, needs: "managerPin" });
const ownWithPin: Rule = (l, t) => (ownBranch(l, t) ? { ok: true, needs: "managerPin" } : no);
const self: Rule = (l, t) => allow(!!l.customerId && t.customerId === l.customerId);

const PERMISSIONS = {
  "board.view": {
    owner: () => full,
    branchManager: (l, t) => (ownBranch(l, t) ? full : no),
    frontDesk: (l, t) => (ownBranch(l, t) ? full : no),
    detailer: (l, t) => (ownBranch(l, t) && t.isToday === true ? { ok: true, view: "limited", todayOnly: true } : no),
  },
  "branches.view": { owner: anyBranch, branchManager: own, frontDesk: own, detailer: own, sales: anyBranch },
  "board.move": { owner: anyBranch, branchManager: own, frontDesk: own },
  "booking.create": { customer: self },
  "club.view": { customer: self },
  "agreedWork.decide": { customer: self },
  "checkout.online": { customer: self },
  "quotation.view": { customer: self },
  "quotation.act": { customer: self },
  "profile.edit": { customer: self },
  "booking.staffCreate": { owner: anyBranch, branchManager: own, frontDesk: own },
  // a Customer changes their own Bookings on the Member App, up to the cut-off
  "booking.reschedule": { owner: anyBranch, branchManager: own, frontDesk: own, customer: self },
  "booking.cancel": { owner: anyBranch, branchManager: own, frontDesk: own, customer: self },
  "walkin.manage": { owner: anyBranch, branchManager: own, frontDesk: own },
  "checkin.perform": { owner: anyBranch, branchManager: own, frontDesk: own },
  "job.view": { owner: anyBranch, branchManager: own, frontDesk: own, detailer: assigned },
  "job.assignDetailer": {
    owner: anyBranch,
    branchManager: own,
    frontDesk: (l, t) => allow(ownBranch(l, t) && t.jobStage === "checkIn"),
  },
  "job.advanceStep": { owner: anyBranch, branchManager: own, frontDesk: own, detailer: assigned },
  "job.addPhoto": { owner: anyBranch, branchManager: own, frontDesk: own, detailer: assigned },
  "job.reportProblem": { owner: anyBranch, branchManager: own, frontDesk: own, detailer: assigned },
  "job.handleProblem": { owner: anyBranch, branchManager: own, frontDesk: own },
  "job.extend": { owner: anyBranch, branchManager: own, frontDesk: own },
  "job.qc": { owner: anyBranch, branchManager: own },
  "job.collect": { owner: anyBranch, branchManager: own, frontDesk: own },
  "checkout.counter": { owner: anyBranch, branchManager: own, frontDesk: own },
  "payment.void": { owner: withPin, branchManager: ownWithPin, frontDesk: ownWithPin },
  "voucher.cancel": { owner: withPin, branchManager: ownWithPin, frontDesk: ownWithPin },
  "quotation.manage": { owner: anyBranch, branchManager: own, frontDesk: own },
  "customer.view": {
    owner: () => ({ ok: true, view: "full" }),
    branchManager: () => ({ ok: true, view: "full" }),
    frontDesk: () => ({ ok: true, view: "full" }),
    sales: () => ({ ok: true, view: "limited" }),
  },
  "customer.create": { owner: anyBranch, branchManager: anyBranch, frontDesk: anyBranch, sales: anyBranch },
  "customer.merge": { owner: anyBranch, branchManager: anyBranch },
  "points.adjust": {
    owner: anyBranch,
    // no amount means no decision, not zero
    branchManager: (_l, { amount }) => {
      if (amount === undefined || !Number.isFinite(amount)) return no;
      return Math.abs(amount) <= ADJUSTMENT_LIMIT ? yes : { ok: true, needs: "ownerApproval" };
    },
  },
  "points.adjust.approve": { owner: anyBranch },
  "tier.inviteBlack": { owner: anyBranch },
  "refund.raise": {
    owner: anyBranch,
    branchManager: (l, t) => allow(t.refundOf === "job" && ownBranch(l, t)),
    sales: (_l, t) => allow(t.refundOf === "car_sale"),
  },
  "refund.approve": { owner: anyBranch },
  "showroom.listings": { owner: anyBranch, sales: anyBranch },
  "showroom.enquiries": { owner: anyBranch, sales: anyBranch },
  "showroom.recordSale": { owner: anyBranch, sales: anyBranch },
  "reports.view": {
    owner: anyBranch,
    branchManager: own,
    frontDesk: (l, t) => allow(ownBranch(l, t) && t.report === "todaysTakings" && t.isToday === true),
    sales: (_l, t) => allow(t.report === "mySales"),
  },
  "reports.export": { owner: anyBranch },
  "audit.view": { owner: anyBranch, branchManager: own },
  "security.view": { owner: anyBranch },
  "staff.manage": {
    owner: anyBranch,
    branchManager: (l, t) => allow(ownBranch(l, t) && (t.staffRole === "frontDesk" || t.staffRole === "detailer")),
  },
  // a Staff member's own sessions, password, theme and language
  "staffProfile.edit": {
    owner: anyBranch,
    branchManager: anyBranch,
    frontDesk: anyBranch,
    detailer: anyBranch,
    sales: anyBranch,
  },
  "managerPin.set": { owner: anyBranch, branchManager: anyBranch },
  "managerPin.approve": { owner: anyBranch, branchManager: own },
  "settings.edit": {
    owner: anyBranch,
    branchManager: (l, t) => allow(ownBranch(l, t) && t.setting === "closed_dates"),
  },
} satisfies Record<string, Partial<Record<Role, Rule>>>;

export type Permission = keyof typeof PERMISSIONS;

const ruleFor = (login: Login, permission: Permission) =>
  Object.hasOwn(PERMISSIONS, permission)
    ? (PERMISSIONS[permission] as Partial<Record<Role, Rule>>)[login.role]
    : undefined;

export function can(login: Login, permission: Permission, target: Target): Decision {
  // no Staff role acts on their own linked Customer, the Owner included
  if (login.role !== "customer" && login.customerId && target.customerId === login.customerId) return no;
  const rule = ruleFor(login, permission);
  return rule ? rule(login, target) : no;
}

// which of a Branch's Jobs the actor may view: all of them, only those assigned to them, or none
export function jobsVisibleAt(login: Login, branchId: string): "all" | "assigned" | null {
  if (can(login, "job.view", { branchId }).ok) return "all";
  return can(login, "job.view", { branchId, assignedDetailerId: login.id }).ok ? "assigned" : null;
}

// whether the role has the permission for any target at all; can() still decides each one
export const holdsPermission = (login: Login, permission: Permission) => ruleFor(login, permission) !== undefined;
