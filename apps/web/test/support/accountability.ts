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
