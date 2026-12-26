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
    { ...cheras, appointmentRecommended: true, doesFilm: true, phone: "+601100009901", whatsapp: "+601100009902" },
    {
      id: KOTA_DAMANSARA,
      code: "kd",
      name: { en: "Kota Damansara", ms: "Kota Damansara", "zh-CN": "哥打白沙罗" },
      appointmentRecommended: true,
      doesFilm: true,
      phone: "+601100009903",
      whatsapp: "+601100009904",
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
  careReminder: null as CareReminder | null,
};

type CareReminder = { dueOn: string; paused: boolean; overdue: boolean };
// overdue as the server decides it; the browser never compares the dates
export const overdueCare = (dueOn = "2026-09-02"): CareReminder => ({ dueOn, paused: false, overdue: true });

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
  careReminder: { dueOn: "2027-01-12", paused: false, overdue: false } as CareReminder | null,
};

const held = { id: HELD_VEHICLE, plate: "BKT 4410", ownership: "held" };

export const VEHICLES = [civic, x5, held];

export function homeBody(over: Record<string, unknown> = {}) {
  return {
    name: "Ahmad Faizal",
    tier: "gold",
    points: {
      spendable: 2350,
      pending: 0,
      qualifying: 4200,
      soonestExpiry: null,
      soonestAvailable: null,
      nextTier: { tier: "platinum", qualifying: 5000 },
      held: [] as { points: number; reason: string; until: string | null }[],
      debt: 0,
    },
    jobs: [] as unknown[],
    visits: [] as unknown[],
    vehicles: VEHICLES,
    lastVisit: null as unknown,
    claim: null as { points: number; notificationId: string } | null,
    ...over,
  };
}

export const homeJob = (over: Record<string, unknown> = {}) => ({
  id: "0193b6c0-0000-7000-8000-000000000901",
  code: "JQ7K2M9X",
  step: "in_progress",
  branch: cheras,
  vehicle: { id: CIVIC, plate: "WXY 8812", make: "Honda", model: "Civic FE" },
  start: "2026-12-12T02:00:00.000Z",
  readyAround: "2026-12-12T12:30:00.000Z",
  awaitingCustomer: false,
  amountDueSen: null,
  ...over,
});

export const NEXT_VISIT = {
  id: BOOKING,
  code: "BK7Q2M",
  status: "confirmed",
  start: "2026-12-12T02:00:00.000Z",
  end: "2026-12-12T12:30:00.000Z",
  branch: cheras,
  vehicle: { id: CIVIC, plate: "WXY 8812", make: "Honda", model: "Civic FE" },
};

const GOES_WITH: Record<string, string[]> = {
  hydro_sealant: [SERVICE.wash],
  ceramic_coating: [SERVICE.basicPolish, SERVICE.finePolish],
};

const service = (sid: string, code: string, en: string, ms: string, zh: string, priceSen: number, mins: number) => ({
  id: sid,
  code,
  name: { en, ms, "zh-CN": zh },
  bayType: code.includes("wash") || code.includes("sealant") ? "wash" : "general",
  isAddOn: code in GOES_WITH,
  priceSen,
  durationMin: mins,
  group: code.includes("wash") || code.includes("sealant") ? "wash" : "polish_coating",
  goesWith: GOES_WITH[code] ?? [],
});

export const SERVICES = {
  wash: service(SERVICE.wash, "premium_car_wash", "Premium Car Wash", "Cucian Premium", "高级洗车", 3000, 30),
  sealant: service(SERVICE.sealant, "hydro_sealant", "Hydro Sealant", "Hydro Sealant", "疏水封釉", 4000, 30),
  basicPolish: service(SERVICE.basicPolish, "basic_polish", "Basic Polish", "Pengilatan Asas", "基础抛光", 26000, 210),
  finePolish: service(SERVICE.finePolish, "fine_polish", "Fine Polish", "Pengilatan Halus", "精细抛光", 52000, 420),
  ceramic: service(SERVICE.ceramic, "ceramic_coating", "Ceramic Coating", "Salutan Seramik", "陶瓷镀膜", 53000, 210),
};

export function optionsBody(over: Record<string, unknown> = {}) {
  return {
    branchId: CHERAS,
    vehicleId: CIVIC,
    sizeClass: "M",
    services: [SERVICES.wash, SERVICES.sealant, SERVICES.basicPolish, SERVICES.finePolish, SERVICES.ceramic],
    addOnRules: {
      requires: [
        { serviceId: SERVICE.sealant, anyOf: [SERVICE.wash] },
        { serviceId: SERVICE.ceramic, anyOf: [SERVICE.basicPolish, SERVICE.finePolish] },
      ],
      atMostOne: [[SERVICE.basicPolish, SERVICE.finePolish]],
    },
    tierDiscountPct: 5,
    terms: { version: 3, acceptedAt: null },
    branch: BRANCHES.branches[0],
    lastBranchId: null as string | null,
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
    cutoffHours: 24,
    // 24 hours after the clock's 08:00, so every start this day is inside the cut-off
    changeViaBranchBefore: myt("2026-12-13", "08:00"),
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
  serviceCodes: services.map((en) => en.toLowerCase().replaceAll(" ", "_")),
  quotedCode: null as string | null,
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

const DETAILING = { id: id(951), name: "WG Detailing" };

const movement = (n: number, type: string, category: string, points: number, at: string, label: string) => ({
  id: id(1100 + n),
  type,
  category,
  points,
  balanceAfter: 0,
  at,
  company: DETAILING,
  label,
});

// after a paid visit: the earn still Pending, the Points spent on the bill already gone
export function pointsBody(over: Record<string, unknown> = {}) {
  return {
    balance: 1473,
    spendable: 1461,
    pendingTotal: 1121,
    pending: [{ points: 1121, availableAt: myt("2026-12-19", "20:30") }],
    onHold: 0,
    frozen: 0,
    expiringSoon: [],
    debt: 0,
    language: "en",
    movements: [
      movement(1, "earn", "job_payment", 1121, myt("2026-12-12", "20:40"), "Points from a Job"),
      movement(2, "spend", "detailing_checkout", -2000, myt("2026-12-12", "20:35"), "Paid toward a Job"),
    ],
    ...over,
  };
}

const TIER_RULES = [
  { tier: "silver", threshold: 0, discountPct: 0, multiplier: 1 },
  { tier: "gold", threshold: 3000, discountPct: 5, multiplier: 1.25 },
  { tier: "platinum", threshold: 10000, discountPct: 10, multiplier: 1.5 },
  { tier: "black", threshold: 25000, discountPct: 15, multiplier: 2 },
];

// just moved up to Platinum, the moment not seen yet
export function tierBody(over: Record<string, unknown> = {}) {
  return {
    tier: "platinum",
    qualifying: 10261,
    heldUntil: null,
    next: { tier: "black", threshold: 25000, needed: 14733 },
    tiers: TIER_RULES,
    moment: { fromTier: "gold", toTier: "platinum", at: myt("2026-12-12", "20:40") },
    history: [
      { fromTier: "gold", toTier: "platinum", reason: "qualifying_up", at: myt("2026-12-12", "20:40") },
      { fromTier: "silver", toTier: "gold", reason: "qualifying_up", at: myt("2025-11-15", "12:00") },
    ],
    ...over,
  };
}

const AUTOMOTIVES = { id: id(952), code: "wg_automotives", name: "Wheelersgate Automotives" };
const DETAILING_REF = { ...DETAILING, code: "wg_detailing" };

export const REWARD = { rm20: id(1201), wash: id(1202), car500: id(1203), car1000: id(1204) };

const reward = (rid: string, company: object, en: string, zh: string, cost: number, short: number) => ({
  id: rid,
  company,
  name: { en, ms: en, "zh-CN": zh },
  description: { en: `${en}, one time.` },
  pointsCost: cost,
  covers: { valueSen: 2000 },
  pointsShort: short,
  canGet: short === 0,
});

// 950 spendable: enough for both detailing Rewards, short of both car ones
export function rewardsBody(over: Record<string, unknown> = {}) {
  return {
    spendable: 950,
    debt: 0,
    held: [] as { points: number; reason: string; until: string | null }[],
    voucherMonths: 6,
    notice: {
      en: "An unused Voucher returns nothing when it expires.",
      ms: "Baucar yang tidak digunakan tidak memulangkan apa-apa.",
      "zh-CN": "优惠券过期未使用将不予退还。",
    },
    rewards: [
      reward(REWARD.rm20, DETAILING_REF, "RM20 off detailing", "美容服务立减 RM20", 400, 0),
      reward(REWARD.wash, DETAILING_REF, "Free Premium Car Wash", "免费高级洗车", 800, 0),
      reward(REWARD.car500, AUTOMOTIVES, "RM500 off your next car", "购车立减 RM500", 10000, 9050),
      reward(REWARD.car1000, AUTOMOTIVES, "RM1,000 off your next car", "购车立减 RM1,000", 20000, 19050),
    ],
    ...over,
  };
}

const QR_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="2" height="2"/></svg>';

// what getting the car wash Reward hands back
export function redeemedBody() {
  return {
    voucher: {
      id: id(1301),
      kind: "reward",
      status: "active",
      name: { en: "Free Premium Car Wash", ms: "Cucian Kereta Premium Percuma", "zh-CN": "免费高级洗车" },
      company: DETAILING_REF,
      covers: { service: { id: SERVICE.wash, name: { en: "Premium Car Wash" } } },
      pointsSpent: 800,
      expiresAt: myt("2027-06-12", "20:30"),
      qrSvg: QR_SVG,
    },
    spendable: 150,
  };
}

// the total is the server's, deliberately not the sum of the rows
export function referralBody(over: Record<string, unknown> = {}) {
  return {
    code: "K7RW2MPA",
    link: "https://root.example.test/?ref=K7RW2MPA",
    referredBy: null,
    joined: [
      { name: null, joinedAt: "2026-12-08T11:00:00+08:00", status: "waiting_first_job", points: 0 },
      { name: "Demo Driver", joinedAt: "2026-11-20T16:45:00+08:00", status: "rewarded", points: 300 },
    ],
    pointsEarned: 1234,
    ...over,
  };
}

export const NOTE = { ready: id(1401), points: id(1402), confirmed: id(1403) };

// the bell, newest first, worded by the server in the Customer's message language
export function notificationsBody(over: Record<string, unknown> = {}) {
  return {
    notifications: [
      {
        id: NOTE.ready,
        event: "job.ready",
        text: "Your Honda Civic FE is ready for collection at Cheras.",
        target: { type: "job", id: JOB.inProgress },
        createdAt: "2026-12-09T15:20:00+08:00",
        readAt: null,
      },
      {
        id: NOTE.points,
        event: "points.earned",
        text: "You earned 517 Points, pending for 7 days.",
        target: { type: "points", id: null },
        createdAt: "2026-12-08T18:05:00+08:00",
        readAt: null,
      },
      {
        id: NOTE.confirmed,
        event: "booking.confirmed",
        text: "Booking BK7Q2M is confirmed for Sat, 12 Dec, 10:00.",
        target: { type: "booking", id: BOOKING },
        createdAt: "2026-12-07T09:00:00+08:00",
        readAt: "2026-12-07T09:30:00+08:00",
      },
    ],
    unread: 2,
    language: "en",
    nextCursor: null,
    ...over,
  };
}
