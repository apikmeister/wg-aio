import { CHERAS_REF, OWNER, SIEW_LING, myt } from "./accountability";

// made-up Refund Requests shaped like the admin refund endpoints
const id = (n: number) => `0193b6c0-0000-7000-8000-${String(n).padStart(12, "0")}`;

export const FARAH_REFUND = id(2601);
export const CAR_REFUND = id(2602);
export const FARAH = id(2603);
export const FARAH_JOB = id(2604);
export const FARAH_LOT = id(2605);
export const TAN = id(2606);
export const TAN_SALE = id(2607);
export const MARCUS = id(2608);
export const PAID = [id(2611), id(2612)] as const;
export const REFUNDED = [id(2621), id(2622)] as const;
export { OWNER, myt };

// Farah's whole RM1,050 on the Cheras Job, waiting with its 1,050-Point Lot frozen
export function refundBody(over: Record<string, unknown> = {}) {
  return {
    id: FARAH_REFUND,
    kind: "job",
    job: { id: FARAH_JOB, code: "JF4R4H01" },
    carSale: null,
    customer: { id: FARAH, name: "Farah Aziz" },
    facts: { tier: "gold", visits: 4, refunds: { count: 1, sen: 9800 } },
    services: [{ en: "Ceramic Coating", ms: "Salutan Seramik", "zh-CN": "陶瓷镀膜" }],
    branch: CHERAS_REF,
    amountSen: 105000,
    isFull: true,
    paidSen: 105000,
    refundedSen: 0,
    reason: "Coating haze on the bonnet and roof a few days after collection.",
    status: "open",
    lot: { id: FARAH_LOT, points: 1050, remaining: 1050, status: "frozen" },
    raisedBy: { id: SIEW_LING, name: "Siew Ling" },
    raisedAt: myt("2026-12-03", "15:40"),
    decidedBy: null,
    decidedAt: null,
    refunds: [],
    pointsClawedBack: 0,
    pointsReturned: 0,
    canApprove: true,
    canReject: true,
    ...over,
  };
}

// what the server sends back once the Owner approves Farah's
export const approvedRefundBody = (over: Record<string, unknown> = {}) =>
  refundBody({
    status: "approved",
    decidedBy: { id: OWNER, name: "Owner (demo)" },
    decidedAt: myt("2026-12-12", "09:10"),
    refundedSen: 105000,
    refunds: [
      { id: REFUNDED[0], method: "credit_card", amountSen: 95000, refundsPaymentId: PAID[0] },
      { id: REFUNDED[1], method: "duitnow_qr", amountSen: 10000, refundsPaymentId: PAID[1] },
    ],
    lot: { id: FARAH_LOT, points: 1050, remaining: 0, status: "closed" },
    pointsClawedBack: 1050,
    pointsReturned: 400,
    canApprove: false,
    canReject: false,
    ...over,
  });

// part of a car sale, raised by Sales
export const carRefundBody = (over: Record<string, unknown> = {}) =>
  refundBody({
    id: CAR_REFUND,
    kind: "car_sale",
    job: null,
    carSale: { id: TAN_SALE, car: "2021 Mercedes-Benz C200 Avantgarde" },
    customer: { id: TAN, name: "Tan Mei Ling" },
    branch: null,
    amountSen: 500000,
    isFull: false,
    paidSen: 16880000,
    reason: "Dent on the rear door found at delivery.",
    lot: null,
    raisedBy: { id: MARCUS, name: "Marcus" },
    raisedAt: myt("2026-12-10", "11:00"),
    ...over,
  });
