// made-up Booking detail shaped like the club and admin endpoints, with fake phones and plates
import { BOOKING, CHERAS, CIVIC, SERVICE, myt } from "./club";

const id = (n: number) => `0193b6c0-0000-7000-8000-${String(n).padStart(12, "0")}`;

export const BAY_G2 = id(802);
export const CUSTOMER = id(1101);
export const DAY = "2026-12-16";

export function detailBody(over: Record<string, unknown> = {}) {
  return {
    id: BOOKING,
    code: "BK7Q2M",
    kind: "service",
    status: "confirmed",
    source: "online",
    branch: {
      id: CHERAS,
      code: "chr",
      name: { en: "Cheras", ms: "Cheras", "zh-CN": "蕉赖" },
      phone: "+601100009901",
      whatsapp: "+601100009902",
    },
    vehicle: { id: CIVIC, plate: "WXY 8812", make: "Honda", model: "Civic FE", sizeClass: "M" },
    start: myt(DAY, "10:00"),
    readyAt: myt(DAY, "20:30"),
    holdExpiresAt: null,
    lines: [
      {
        serviceId: SERVICE.finePolish,
        name: { en: "Fine Polish", ms: "Pengilatan Halus", "zh-CN": "精细抛光" },
        priceSen: 52000,
        durationMin: 420,
      },
      {
        serviceId: SERVICE.ceramic,
        name: { en: "Ceramic Coating", ms: "Salutan Seramik", "zh-CN": "陶瓷镀膜" },
        priceSen: 53000,
        durationMin: 210,
      },
    ],
    deposit: { requiredSen: 10000, paidSen: 10000, outcome: null, checkoutId: null },
    termsVersion: 3,
    cutoff: { at: myt("2026-12-15", "10:00"), hours: 24, passed: false },
    estimate: { totalSen: 105000, tierDiscountPct: 5, estimatedTotalSen: 99750 },
    jobStep: null as string | null,
    canReschedule: true,
    canCancel: true,
    jobId: null,
    ...over,
  };
}

export function adminDetailBody(over: Record<string, unknown> = {}) {
  return detailBody({
    bay: { id: BAY_G2, code: "G2", type: "general" },
    customer: { id: CUSTOMER, name: "Siti Test", phone: "+601100001001" },
    payments: [
      {
        id: id(1201),
        kind: "deposit",
        channel: "online",
        method: "fpx",
        amountSen: 10000,
        paidAt: myt("2026-12-12", "08:05"),
      },
    ],
    canCheckIn: false,
    ...over,
  });
}

export function startsBody(date = DAY, over: Record<string, unknown> = {}) {
  return {
    date,
    durationMin: 630,
    bayType: "general",
    hours: { opensAt: myt(date, "10:00"), closesAt: myt(date, "21:00") },
    starts: [
      { start: myt(date, "10:00"), readyAt: myt(date, "20:30") },
      { start: myt(date, "11:00"), readyAt: myt(date, "21:30") },
    ],
    ...over,
  };
}

export function previewBody(over: Record<string, unknown> = {}) {
  return {
    cutoffAt: myt("2026-12-15", "10:00"),
    insideCutoff: false,
    canCancel: true,
    depositPaidSen: 10000,
    depositOutcome: "refunded",
    refundSen: 10000,
    ...over,
  };
}
