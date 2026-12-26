import { CHERAS, myt } from "./club";

// made-up audit, Adjustment Request and sign-in data shaped like the admin endpoints
const id = (n: number) => `0193b6c0-0000-7000-8000-${String(n).padStart(12, "0")}`;

export { CHERAS, myt };
export const SIEW_LING = id(102);
export const OWNER = id(101);
export const AHMAD = id(201);
export const JESSICA = id(2101);
export const CX5_BOOKING = id(2201);
export const CIVIC_JOB = id(2301);

export const CHERAS_REF = { id: CHERAS, code: "chr", name: { en: "Cheras", ms: "Cheras", "zh-CN": "蕉赖" } };

export function entryBody(over: Record<string, unknown> = {}) {
  return {
    id: 9001,
    action: "booking.auto_move",
    actor: { id: SIEW_LING, name: "Siew Ling" },
    approver: null,
    branch: CHERAS_REF,
    customer: { id: JESSICA, name: "Jessica Yap" },
    target: { type: "booking", id: CX5_BOOKING },
    before: { bayCode: "G1" },
    after: { bayCode: "F1", start: "13:00" },
    reason: null,
    realAt: myt("2026-12-08", "14:02"),
    demoAt: myt("2026-12-12", "10:40"),
    ...over,
  };
}

export const QC_PASS = entryBody({
  id: 9002,
  action: "job.qc",
  customer: { id: AHMAD, name: "Ahmad Rizal" },
  target: { type: "job", id: CIVIC_JOB },
  before: { step: "qc" },
  after: { step: "ready", result: "pass" },
  realAt: myt("2026-12-08", "14:09"),
  demoAt: myt("2026-12-12", "20:30"),
});

export const ADJUSTMENT = id(2401);
export const OTHER_ADJUSTMENT = id(2402);
export const WONG = id(2102);

export function adjustmentBody(over: Record<string, unknown> = {}) {
  return {
    id: ADJUSTMENT,
    customer: { id: WONG, name: "Wong Kar Mun" },
    facts: { tier: "gold", visits: 4, refunds: { count: 0, sen: 0 } },
    points: 800,
    category: "compensation",
    qualifying: false,
    reason: "Car came back with the rear left door panel missed. Customer had to return.",
    status: "pending",
    requester: { id: SIEW_LING, name: "Siew Ling" },
    branch: CHERAS_REF,
    requestedAt: myt("2026-12-11", "17:20"),
    decidedBy: null,
    decidedAt: null,
    canApprove: true,
    canReject: true,
    ...over,
  };
}

export const SESSION = { owner: id(2501), siewLing: id(2502), ahmad: id(2503), ahmadLaptop: id(2504) };

export const securityBaseline = () => ({
  passwordMinLength: 10,
  signInLockout: { attempts: 5, addressAttempts: 20, minutes: 15 },
  otp: { digits: 6, expiryMinutes: 5, attempts: 3 },
  sessions: { clubDays: 30, adminHours: 12, adminIdleMinutes: 30 },
  reauth: {
    minutes: 5,
    adjustmentsOver: 500,
    actions: [
      "adjustments_over_limit",
      "staff_role_change",
      "refund_approval",
      "customer_merge",
      "terms_and_prices",
      "manager_pin",
    ],
  },
});

export function securityBody(over: Record<string, unknown> = {}) {
  return {
    events: [
      {
        id: 7003,
        kind: "locked",
        login: null,
        site: "club",
        scope: "identifier",
        at: myt("2026-12-08", "13:58"),
      },
      {
        id: 7002,
        kind: "sign_in_failed",
        login: { id: SIEW_LING, name: "Siew Ling" },
        site: "admin",
        scope: null,
        at: myt("2026-12-08", "13:40"),
      },
      {
        id: 7001,
        kind: "sign_in",
        login: { id: OWNER, name: "Owner (demo)" },
        site: "admin",
        scope: null,
        at: myt("2026-12-08", "13:30"),
      },
    ],
    sessions: [
      {
        id: SESSION.ahmad,
        site: "club",
        login: { id: AHMAD, name: "Ahmad Rizal", role: null },
        device: "Mozilla/5.0 (iPhone)",
        createdAt: myt("2026-12-08", "13:35"),
        lastSeenAt: myt("2026-12-08", "14:10"),
        current: false,
      },
      {
        id: SESSION.siewLing,
        site: "admin",
        login: { id: SIEW_LING, name: "Siew Ling", role: "branch_manager" },
        device: null,
        createdAt: myt("2026-12-08", "13:41"),
        lastSeenAt: myt("2026-12-08", "14:05"),
        current: false,
      },
      {
        id: SESSION.owner,
        site: "admin",
        login: { id: OWNER, name: "Owner (demo)", role: "owner" },
        device: "Mozilla/5.0 (Macintosh)",
        createdAt: myt("2026-12-08", "13:30"),
        lastSeenAt: myt("2026-12-08", "14:12"),
        current: true,
      },
    ],
    // the lockouts still in force, which the server lists apart from the recent events
    lockouts: [
      {
        id: 7003,
        login: null,
        site: "club",
        scope: "identifier",
        at: myt("2026-12-08", "13:58"),
        until: myt("2026-12-08", "14:13"),
      },
      {
        id: 6120,
        login: { id: SIEW_LING, name: "Siew Ling" },
        site: "admin",
        scope: "password",
        at: myt("2026-12-08", "14:02"),
        until: myt("2026-12-08", "14:17"),
      },
    ],
    baseline: securityBaseline(),
    ...over,
  };
}

export const AHMAD_POINTS = entryBody({
  id: 9003,
  action: "points.spend",
  actor: null,
  customer: { id: AHMAD, name: "Ahmad Rizal" },
  target: { type: "points_lot", id: null },
  before: null,
  after: { points: -2000 },
  realAt: myt("2026-12-08", "14:11"),
  demoAt: myt("2026-12-12", "20:31"),
});
