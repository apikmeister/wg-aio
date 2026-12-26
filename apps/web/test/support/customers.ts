import { CHERAS_REF } from "./accountability";
import { BRANCHES, myt } from "./club";

// made-up Customers shaped like the admin Customer endpoints, with fake phones
const id = (n: number) => `0193b6c0-0000-7000-8000-${String(n).padStart(12, "0")}`;

export { myt };
export const RAJESH = id(3101);
export const NURUL = id(3102);
export const ROSNAH = id(3103);
export const ROSNAH_KEPT = id(3104);
export const MYVI = id(3201);
export const JOB_HERE = id(3301);
export const JOB_THERE = id(3302);
export const BOOKING_HERE = id(3303);
export const BOOKING_THERE = id(3304);
export const LOT_OPEN = id(3401);
export const LOT_CLOSED = id(3402);
export const MOVEMENT = id(3501);
export const VOUCHER = id(3601);
export const USED_VOUCHER = id(3602);
export const RETURNED_LOT = id(3603);
export const SIEW_LING = id(3701);
export const OWNER = id(3702);

const DETAILING = { id: id(3801), name: "WG Detailing" };
const { id: kdId, code: kdCode, name: kdName } = BRANCHES.branches[1]!;
const KD_REF = { id: kdId, code: kdCode, name: kdName };

export function searchItem(over: Record<string, unknown> = {}) {
  return {
    id: RAJESH,
    name: "Rajesh Kumar",
    phone: "011-•••• 1004",
    tier: "silver",
    plates: ["VBN 1234"],
    mergedInto: null,
    ...over,
  };
}

export function profileBody(over: Record<string, unknown> = {}) {
  return {
    id: RAJESH,
    name: "Rajesh Kumar",
    phone: "+601100001004",
    messageLanguage: "en",
    mergedInto: null,
    login: { status: "active", email: "rajesh@example.test", emailVerified: true },
    garage: [{ id: MYVI, plate: "VBN 1234", make: "Perodua", model: "Myvi", sizeClass: "S" }],
    bookings: [
      {
        id: BOOKING_HERE,
        code: "BK7M2Q4N",
        kind: "service",
        status: "confirmed",
        branch: CHERAS_REF,
        vehicle: { plate: "VBN 1234", make: "Perodua", model: "Myvi" },
        start: myt("2026-12-12", "10:00"),
        end: myt("2026-12-12", "11:30"),
        readOnly: false,
      },
      {
        id: BOOKING_THERE,
        code: "BK3T8V6W",
        kind: "service",
        status: "tentative",
        branch: KD_REF,
        vehicle: { plate: "VBN 1234", make: "Perodua", model: "Myvi" },
        start: myt("2026-12-15", "14:00"),
        end: myt("2026-12-15", "15:00"),
        readOnly: true,
      },
    ],
    paid12m: { jobsSen: 84500, carsSen: 0 },
    jobs: [
      {
        id: JOB_HERE,
        code: "JR4P7Q2M",
        step: "collected",
        branch: CHERAS_REF,
        vehicle: { plate: "VBN 1234", make: "Perodua", model: "Myvi" },
        start: myt("2026-06-02", "10:00"),
        collectedAt: myt("2026-06-02", "16:30"),
        services: [{ en: "Fine Polish" }, { en: "Ceramic Coating" }],
        workSen: 105000,
        paidSen: 79750,
        readOnly: false,
      },
      {
        id: JOB_THERE,
        code: "JK9W3X5T",
        step: "collected",
        branch: KD_REF,
        vehicle: { plate: "VBN 1234", make: "Perodua", model: "Myvi" },
        start: myt("2025-12-20", "11:00"),
        collectedAt: myt("2025-12-20", "12:00"),
        services: [{ en: "Wash" }],
        workSen: 5000,
        paidSen: 4750,
        readOnly: true,
      },
    ],
    points: {
      balance: 1240,
      pending: 0,
      debt: 0,
      onHold: 0,
      lots: [
        {
          id: LOT_OPEN,
          category: "job_payment",
          company: DETAILING,
          amount: 400,
          remaining: 400,
          status: "available",
          earnedAt: myt("2024-12-20", "12:00"),
          availableAt: myt("2024-12-27", "12:00"),
          expiresAt: myt("2026-12-20", "12:00"),
          qualifying: true,
          originLotId: null,
        },
        {
          id: LOT_CLOSED,
          category: "goodwill",
          company: DETAILING,
          amount: 100,
          remaining: 0,
          status: "closed",
          earnedAt: myt("2025-01-05", "12:00"),
          availableAt: myt("2025-01-05", "12:00"),
          expiresAt: myt("2027-01-05", "12:00"),
          qualifying: false,
          originLotId: null,
        },
      ],
      movements: [
        {
          id: MOVEMENT,
          type: "earn",
          category: "job_payment",
          points: 660,
          balanceAfter: 1240,
          pendingAfter: 660,
          at: myt("2026-06-09", "16:30"),
          company: DETAILING,
          reason: null,
        },
      ],
    },
    tier: {
      tier: "silver",
      qualifying: 660,
      heldUntil: null,
      history: [{ fromTier: "gold", toTier: "silver", reason: "monthly_check", at: myt("2026-03-01", "00:05") }],
    },
    vouchers: [
      {
        id: VOUCHER,
        kind: "reward",
        status: "active",
        name: { en: "RM20 off a wash", ms: "RM20 diskaun cucian", "zh-CN": "洗车减RM20" },
        company: DETAILING,
        expiresAt: myt("2027-03-01", "12:00"),
      },
      {
        id: USED_VOUCHER,
        kind: "welcome_ceramic",
        status: "used",
        name: null,
        company: DETAILING,
        expiresAt: myt("2026-08-01", "12:00"),
      },
    ],
    approvers: [
      { id: OWNER, name: "Owner (demo)" },
      { id: SIEW_LING, name: "Siew Ling" },
    ],
    can: { adjust: false, merge: false, inviteBlack: false, cancelVoucher: false, qualifyingAdjustment: false },
    ...over,
  };
}

export const OWNER_CAN = {
  adjust: true,
  merge: true,
  inviteBlack: true,
  cancelVoucher: true,
  qualifyingAdjustment: true,
};
export const MANAGER_CAN = { ...OWNER_CAN, inviteBlack: false, qualifyingAdjustment: false };

export function mergePreviewBody(over: Record<string, unknown> = {}) {
  return {
    survivor: { id: RAJESH, name: "Rajesh Kumar", phone: "011-•••• 1004", tier: "silver" },
    other: { id: NURUL, name: "Nurul Huda", phone: "011-•••• 1003", tier: "silver" },
    moves: {
      vehicles: 1,
      bookings: 0,
      jobs: 1,
      vouchers: 0,
      lots: 1,
      points: 350,
      pendingPoints: 0,
      debt: 0,
      login: "none",
      emailMoves: false,
    },
    blockers: [],
    ...over,
  };
}
