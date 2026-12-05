export type Role = "owner" | "branchManager" | "frontDesk" | "detailer" | "sales";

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
  refundOf?: "job" | "carSale";
  report?: "todaysTakings" | "revenue" | "mySales" | (string & {});
  setting?: "closedDates" | (string & {});
  amount?: number;
};

export type Decision = { ok: false } | { ok: true; needs?: "managerPin" | "ownerApproval"; view?: "full" | "limited" };

type Rule = (login: Login, target: Target) => Decision;

const yes: Decision = { ok: true };
const no: Decision = { ok: false };
const allow = (cond: boolean): Decision => (cond ? yes : no);
const ownBranch = (login: Login, target: Target) => !!login.branchId && target.branchId === login.branchId;

const all: Rule = () => yes;
const own: Rule = (l, t) => allow(ownBranch(l, t));
const assigned: Rule = (l, t) => allow(ownBranch(l, t) && t.assignedDetailerId === l.id);
const pin: Rule = () => ({ ok: true, needs: "managerPin" });
const ownPin: Rule = (l, t) => (ownBranch(l, t) ? { ok: true, needs: "managerPin" } : no);

const PERMISSIONS = {
  "board.view": {
    owner: all,
    branchManager: own,
    frontDesk: own,
    detailer: (l, t) => allow(ownBranch(l, t) && t.isToday === true),
  },
  "board.move": { owner: all, branchManager: own, frontDesk: own },
  "booking.staffCreate": { owner: all, branchManager: own, frontDesk: own },
  "booking.reschedule": { owner: all, branchManager: own, frontDesk: own },
  "booking.cancel": { owner: all, branchManager: own, frontDesk: own },
  "walkin.manage": { owner: all, branchManager: own, frontDesk: own },
  "checkin.perform": { owner: all, branchManager: own, frontDesk: own },
  "job.view": { owner: all, branchManager: own, frontDesk: own, detailer: assigned },
  "job.assignDetailer": {
    owner: all,
    branchManager: own,
    frontDesk: (l, t) => allow(ownBranch(l, t) && t.jobStage === "checkIn"),
  },
  "job.advanceStep": { owner: all, branchManager: own, frontDesk: own, detailer: assigned },
  "job.addPhoto": { owner: all, branchManager: own, frontDesk: own, detailer: assigned },
  "job.reportProblem": { owner: all, branchManager: own, frontDesk: own, detailer: assigned },
  "job.extend": { owner: all, branchManager: own, frontDesk: own },
  "job.qc": { owner: all, branchManager: own },
  "job.collect": { owner: all, branchManager: own, frontDesk: own },
  "checkout.counter": { owner: all, branchManager: own, frontDesk: own },
  "payment.void": { owner: pin, branchManager: ownPin, frontDesk: ownPin },
  "voucher.cancel": { owner: pin, branchManager: ownPin, frontDesk: ownPin },
  "quotation.manage": { owner: all, branchManager: own, frontDesk: own },
  "customer.view": {
    owner: () => ({ ok: true, view: "full" }),
    branchManager: () => ({ ok: true, view: "full" }),
    frontDesk: () => ({ ok: true, view: "full" }),
    sales: () => ({ ok: true, view: "limited" }),
  },
  "customer.create": { owner: all, branchManager: all, frontDesk: all, sales: all },
  "customer.merge": { owner: all, branchManager: all },
  "points.adjust": {
    owner: all,
    branchManager: (_l, t) => (Math.abs(t.amount ?? 0) <= 500 ? yes : { ok: true, needs: "ownerApproval" }),
  },
  "points.adjust.approve": { owner: all },
  "tier.inviteBlack": { owner: all },
  "refund.raise": {
    owner: all,
    branchManager: (l, t) => allow(t.refundOf === "job" && ownBranch(l, t)),
    sales: (_l, t) => allow(t.refundOf === "carSale"),
  },
  "refund.approve": { owner: all },
  "showroom.listings": { owner: all, sales: all },
  "showroom.enquiries": { owner: all, sales: all },
  "showroom.recordSale": { owner: all, sales: all },
  "reports.view": {
    owner: all,
    branchManager: own,
    frontDesk: (l, t) => allow(ownBranch(l, t) && t.report === "todaysTakings"),
    sales: (_l, t) => allow(t.report === "mySales"),
  },
  "reports.export": { owner: all },
  "audit.view": { owner: all, branchManager: own },
  "security.view": { owner: all },
  "staff.manage": {
    owner: all,
    branchManager: (l, t) => allow(ownBranch(l, t) && (t.staffRole === "frontDesk" || t.staffRole === "detailer")),
  },
  "settings.edit": { owner: all, branchManager: (l, t) => allow(ownBranch(l, t) && t.setting === "closedDates") },
} satisfies Record<string, Partial<Record<Role, Rule>>>;

export type Permission = keyof typeof PERMISSIONS;

export function can(login: Login, permission: Permission, target: Target): Decision {
  // nobody acts on their own linked Customer, the Owner included
  if (login.customerId && target.customerId === login.customerId) return no;
  const rule = Object.hasOwn(PERMISSIONS, permission)
    ? (PERMISSIONS[permission] as Partial<Record<Role, Rule>>)[login.role]
    : undefined;
  return rule ? rule(login, target) : no;
}
