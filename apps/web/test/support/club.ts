// made-up Member data shaped like the club endpoints, with fake plates and prices
const id = (n: number) => `0193b6c0-0000-7000-8000-${String(n).padStart(12, "0")}`;

export const CHERAS = id(901);
export const KOTA_DAMANSARA = id(902);
export const CIVIC = id(501);
export const X5 = id(502);
export const HELD_VEHICLE = id(503);
export const BOOKING = id(601);
export const CHECKOUT = id(602);

export const SERVICE = {
  wash: id(701),
  sealant: id(702),
  basicPolish: id(703),
  finePolish: id(704),
  ceramic: id(705),
} as const;

const cheras = { id: CHERAS, code: "chr", name: { en: "Cheras", ms: "Cheras", "zh-CN": "蕉赖" } };

export const BRANCHES = {
  branches: [
    { ...cheras, appointmentRecommended: true, doesFilm: true },
    {
      id: KOTA_DAMANSARA,
      code: "kd",
      name: { en: "Kota Damansara", ms: "Kota Damansara", "zh-CN": "哥打白沙罗" },
      appointmentRecommended: true,
      doesFilm: true,
    },
  ],
};

const civic = {
  id: CIVIC,
  plate: "WXY 8812",
  make: "Honda",
  model: "Civic FE",
  colour: "Platinum White",
  year: 2023,
  sizeClass: "M",
  ownership: "owned",
  warranties: [] as { product: string; coverage: string; startsOn: string; endsOn: string }[],
};

const x5 = {
  id: X5,
  plate: "VFR 365",
  make: "BMW",
  model: "X5",
  colour: "Carbon Black",
  year: 2023,
  sizeClass: "L",
  ownership: "owned",
  warranties: [{ product: "SunTek PPF", coverage: "Full body", startsOn: "2025-01-10", endsOn: "2030-01-10" }],
};

const held = { id: HELD_VEHICLE, plate: "BKT 4410", ownership: "held" };

export const VEHICLES = [civic, x5, held];

export function homeBody(over: Record<string, unknown> = {}) {
  return {
    tier: "gold",
    points: {
      spendable: 2350,
      pending: 0,
      qualifying: 4200,
      soonestExpiry: null,
      soonestAvailable: null,
      nextTier: { tier: "platinum", qualifying: 5000 },
    },
    nextVisit: null,
    vehicles: VEHICLES,
    ...over,
  };
}

export const NEXT_VISIT = {
  id: BOOKING,
  code: "BK7Q2M",
  status: "confirmed",
  start: "2026-12-12T02:00:00.000Z",
  end: "2026-12-12T12:30:00.000Z",
  branch: cheras,
  vehicle: { id: CIVIC, plate: "WXY 8812", make: "Honda", model: "Civic FE" },
};

const service = (sid: string, code: string, en: string, ms: string, zh: string, priceSen: number, mins: number) => ({
  id: sid,
  code,
  name: { en, ms, "zh-CN": zh },
  bayType: code.includes("wash") || code.includes("sealant") ? "wash" : "general",
  isAddOn: code === "hydro_sealant" || code === "ceramic_coating",
  priceSen,
  durationMin: mins,
});

export function optionsBody(over: Record<string, unknown> = {}) {
  return {
    branchId: CHERAS,
    vehicleId: CIVIC,
    sizeClass: "M",
    services: [
      service(SERVICE.wash, "premium_car_wash", "Premium Car Wash", "Cucian Premium", "高级洗车", 3000, 30),
      service(SERVICE.sealant, "hydro_sealant", "Hydro Sealant", "Hydro Sealant", "疏水封釉", 4000, 30),
      service(SERVICE.basicPolish, "basic_polish", "Basic Polish", "Pengilatan Asas", "基础抛光", 26000, 210),
      service(SERVICE.finePolish, "fine_polish", "Fine Polish", "Pengilatan Halus", "精细抛光", 52000, 420),
      service(SERVICE.ceramic, "ceramic_coating", "Ceramic Coating", "Salutan Seramik", "陶瓷镀膜", 53000, 210),
    ],
    addOnRules: {
      requires: [
        { serviceId: SERVICE.sealant, anyOf: [SERVICE.wash] },
        { serviceId: SERVICE.ceramic, anyOf: [SERVICE.basicPolish, SERVICE.finePolish] },
      ],
      atMostOne: [[SERVICE.basicPolish, SERVICE.finePolish]],
    },
    tierDiscountPct: 5,
    terms: { version: 3, acceptedAt: null },
    ...over,
  };
}

export const myt = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+08:00`).toISOString();

// the totals are deliberately odd numbers no browser sum would land on
export function availabilityBody(over: Record<string, unknown> = {}) {
  return {
    date: "2026-12-12",
    durationMin: 630,
    bayType: "general",
    hours: { opensAt: myt("2026-12-12", "10:00"), closesAt: myt("2026-12-12", "21:00") },
    starts: [
      { start: myt("2026-12-12", "10:00"), readyAt: myt("2026-12-12", "20:30") },
      { start: myt("2026-12-12", "11:00"), readyAt: myt("2026-12-12", "21:30") },
    ],
    totalSen: 105000,
    tierDiscountPct: 5,
    estimatedTotalSen: 99750,
    depositSen: 10000,
    holdMinutes: 15,
    ...over,
  };
}

export function bookingBody(over: Record<string, unknown> = {}) {
  return {
    id: BOOKING,
    code: "BK7Q2M",
    status: "tentative",
    branchId: CHERAS,
    vehicleId: CIVIC,
    bay: { id: id(801), code: "G2", type: "general" },
    start: myt("2026-12-12", "10:00"),
    readyAt: myt("2026-12-12", "20:30"),
    holdExpiresAt: myt("2026-12-12", "08:45"),
    lines: [
      { serviceId: SERVICE.finePolish, priceSen: 52000, durationMin: 420 },
      { serviceId: SERVICE.ceramic, priceSen: 53000, durationMin: 210 },
    ],
    totalSen: 105000,
    tierDiscountPct: 5,
    estimatedTotalSen: 99750,
    depositSen: 10000,
    checkoutId: CHECKOUT,
    termsVersion: 3,
    ...over,
  };
}

export function checkoutBody(over: Record<string, unknown> = {}) {
  return {
    id: CHECKOUT,
    purpose: "deposit",
    amountSen: 10000,
    status: "open",
    expiresAt: myt("2026-12-12", "08:45"),
    secondsLeft: 872,
    methods: ["duitnow_qr", "fpx", "card"],
    booking: { id: BOOKING, code: "BK7Q2M", status: "tentative" },
    quotationRequestId: null,
    ...over,
  };
}

export const CLOCK = { now: myt("2026-12-12", "08:00") };

export const JOB = { collected: id(1001), inProgress: id(1002) };

const job = (jid: string, code: string, step: string, start: string, done: string | null, services: string[]) => ({
  id: jid,
  code,
  step,
  branch: cheras,
  start,
  collectedAt: done,
  services: services.map((en) => ({ en })),
});

export function vehicleDetailBody(over: Record<string, unknown> = {}) {
  return {
    ...x5,
    jobs: [
      job(JOB.inProgress, "JX5W2Q", "in_progress", myt("2026-12-12", "10:00"), null, ["Premium Car Wash"]),
      job(JOB.collected, "JX5A1B", "collected", myt("2025-01-08", "10:00"), myt("2025-01-10", "17:00"), [
        "Full PPF",
        "Ceramic Coating",
      ]),
    ],
    careReminder: { dueOn: "2027-01-12", paused: false },
    ...over,
  };
}

export const HELD = held;

export const ME = {
  id: id(201),
  site: "club",
  customerId: id(301),
  staff: null,
  uiLanguage: "en",
  theme: "light",
};
