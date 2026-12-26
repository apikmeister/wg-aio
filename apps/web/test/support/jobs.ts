// made-up Job data shaped like the check-in and Job endpoints, with fake phones and plates
import { CHERAS, CIVIC, SERVICE, myt } from "./club";

const id = (n: number) => `0193b6c0-0000-7000-8000-${String(n).padStart(12, "0")}`;

export const JOB = id(1001);
export const BOOKING_ID = id(1002);
export const AHMAD = id(1003);
export const AMIR = id(1004);
export const HAFIZ = id(1005);
export const PHOTO = [id(1101), id(1102), id(1103)] as const;
export const TRANSFER = id(1201);
export const BAY = { id: id(1301), code: "G2" };
export const QR_TOKEN = "q".repeat(43);

const names = (en: string, ms: string, zh: string) => ({ en, ms, "zh-CN": zh });
const FINE_POLISH = names("Fine Polish", "Pengilatan Halus", "精细抛光");
const CERAMIC = names("Ceramic Coating", "Salutan Seramik", "陶瓷镀膜");

const line = (serviceId: string, name: ReturnType<typeof names>, priceSen: number, durationMin: number) => ({
  serviceId,
  quotationLineId: null,
  name,
  customDescription: null,
  priceSen,
  durationMin,
  tierDiscountable: true,
});

export const BOOKED_LINES = [
  line(SERVICE.finePolish, FINE_POLISH, 52000, 420),
  line(SERVICE.ceramic, CERAMIC, 53000, 210),
];
export const SCRATCH_LINE = {
  serviceId: null,
  quotationLineId: null,
  name: null,
  customDescription: "Bumper scratch touch-up",
  priceSen: 8100,
  durationMin: 30,
  tierDiscountable: false,
};

export function matchBody(over: Record<string, unknown> = {}) {
  return {
    id: BOOKING_ID,
    code: "BK7Q2M",
    kind: "service",
    source: "online",
    start: myt("2026-12-12", "10:00"),
    readyAt: myt("2026-12-12", "20:30"),
    customer: { id: AHMAD, name: "Ahmad Rizal", phone: "+601100001001" },
    vehicle: { id: CIVIC, plate: "WXY 8812", make: "Honda", model: "Civic FE", sizeClass: "M" },
    bay: BAY,
    services: [FINE_POLISH, CERAMIC],
    totalSen: 105000,
    termsToAccept: null,
    heldTransfers: [],
    ...over,
  };
}

export function agreedWorkBody(over: Record<string, unknown> = {}) {
  return {
    version: 1,
    status: "proposed",
    approval: null,
    totalSen: 105000,
    bookedTotalSen: 105000,
    awaitingCustomer: false,
    decidedAt: null,
    lines: BOOKED_LINES,
    ...over,
  };
}

export function adminJobBody(over: Record<string, unknown> = {}, work: Record<string, unknown> = {}) {
  return {
    id: JOB,
    code: "JQ7K2M9X",
    step: "checked_in",
    branchId: CHERAS,
    bookingId: BOOKING_ID,
    customerId: AHMAD,
    vehicleId: CIVIC,
    sizeClass: "M",
    mileageKm: 42000,
    damageNotes: "Scratch on the rear bumper",
    assignedDetailerId: null,
    agreedWork: agreedWorkBody(work),
    ...over,
  };
}

export const photoBody = (n: 0 | 1 | 2, purpose = "job_before") => ({
  id: PHOTO[n],
  purpose,
  url: `https://bucket.example.test/clean/${PHOTO[n]}.webp?sig=${n}`,
  expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
});

const service = (sid: string, code: string, name: ReturnType<typeof names>, priceSen: number, isAddOn = false) => ({
  id: sid,
  code,
  name,
  bayType: "general",
  isAddOn,
  priceSen,
  durationMin: 60,
});

export function checkInJobBody(over: Record<string, unknown> = {}, job: Record<string, unknown> = {}) {
  return {
    job: adminJobBody(job),
    bookingCode: "BK7Q2M",
    customer: { id: AHMAD, name: "Ahmad Rizal" },
    vehicle: { id: CIVIC, plate: "WXY 8812", make: "Honda", model: "Civic FE" },
    bay: BAY,
    photos: [],
    services: [
      service(SERVICE.wash, "premium_car_wash", names("Premium Car Wash", "Cucian Premium", "高级洗车"), 3000),
      service(SERVICE.finePolish, "fine_polish", FINE_POLISH, 52000),
      service(SERVICE.ceramic, "ceramic_coating", CERAMIC, 53000, true),
    ],
    addOnRules: { requires: [{ serviceId: SERVICE.ceramic, anyOf: [SERVICE.finePolish] }], atMostOne: [] },
    detailers: [
      { id: AMIR, name: "Amir" },
      { id: HAFIZ, name: "Hafiz" },
    ],
    ...over,
  };
}

export function clubAgreedWorkBody(over: Record<string, unknown> = {}) {
  return {
    jobId: JOB,
    jobCode: "JQ7K2M9X",
    ...agreedWorkBody({
      totalSen: 113100,
      awaitingCustomer: true,
      lines: [...BOOKED_LINES, SCRATCH_LINE],
    }),
    bookedLines: BOOKED_LINES,
    damageNotes: "Scratch on the rear bumper",
    ...over,
  };
}

export function clubJobBody(over: Record<string, unknown> = {}) {
  return {
    id: JOB,
    code: "JQ7K2M9X",
    step: "in_progress",
    branch: {
      id: CHERAS,
      code: "chr",
      name: names("Cheras", "Cheras", "蕉赖"),
      phone: "+60390001002",
      whatsapp: "+60390001002",
    },
    vehicle: { id: CIVIC, plate: "WXY 8812", make: "Honda", model: "Civic FE" },
    readyAround: myt("2026-12-12", "20:30"),
    steps: [
      { step: "checked_in", at: myt("2026-12-12", "10:04") },
      { step: "in_progress", at: myt("2026-12-12", "10:12") },
    ],
    detailerName: "Amir",
    agreedWork: { version: 1, status: "agreed", awaitingCustomer: false },
    photos: [photoBody(0), photoBody(1), photoBody(2)],
    serviceCodes: ["polish_fine"],
    quotedCode: null as string | null,
    receipt: null,
    ...over,
  };
}

// what a Detailer is shown: a first name, and never a phone, Points or history
export function detailerJobBody(over: Record<string, unknown> = {}) {
  const step = (over.step as string | undefined) ?? "in_progress";
  return {
    id: JOB,
    code: "JQ7K2M9X",
    step,
    stage: step === "checked_in" ? "check_in" : step,
    bay: { id: id(1301), code: "G2" },
    start: myt("2026-12-12", "10:00"),
    end: myt("2026-12-12", "20:30"),
    customer: { firstName: "Ahmad" },
    vehicle: { make: "Honda", model: "Civic FE", colour: "White", plate: "WXY 8812" },
    damageNotes: "Scratch on the rear bumper",
    agreedWork: {
      version: 2,
      status: "agreed",
      lines: [...BOOKED_LINES, SCRATCH_LINE].map(({ name, customDescription, durationMin }) => ({
        name,
        customDescription,
        durationMin,
      })),
    },
    photos: [
      { id: PHOTO[0], purpose: "job_before" },
      { id: PHOTO[1], purpose: "job_before" },
    ],
    ...over,
  };
}

export const photoLinkBody = (photoId: string) => ({
  url: `https://bucket.example.test/clean/${photoId}.webp?sig=1`,
  expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
});

export const VOUCHER = id(1401);
export const PAYMENT = [id(1501), id(1502), id(1503)] as const;
export const SIEW_LING = id(1601);
export const OWNER = id(1602);
export const NADIA = id(1603);

// Gold, Fine Polish M + Ceramic Coating M with the RM100 Deposit paid, before Points
export function clubBillBody(over: Record<string, unknown> = {}) {
  const bill = {
    jobId: JOB,
    jobCode: "JQ7K2M9X",
    lines: BOOKED_LINES.map(({ serviceId, quotationLineId, name, customDescription, priceSen, tierDiscountable }) => ({
      serviceId,
      quotationLineId,
      name,
      customDescription,
      priceSen,
      tierDiscountable,
    })),
    subtotalSen: 105000,
    tier: "gold",
    tierDiscountPct: 5,
    tierDiscountSen: 5250,
    afterDiscountSen: 99750,
    vouchers: [],
    voucherUsed: null,
    spendablePoints: 3460,
    pointsDebt: false,
    maxPoints: 3460,
    pointsSpent: 0,
    pointsSpentValueSen: 0,
    pointsRule: { step: 20, min: 100, senPerPoint: 5 },
    depositPaidSen: 10000,
    balancePaidSen: 0,
    amountDueSen: 89750,
    ...over,
  };
  return { ...bill, chosen: { voucher: null, points: 0, pointsValueSen: 0, amountDueSen: bill.amountDueSen } };
}

// stands in for the server pricing the Voucher and Points a bill read asks about
export function pricedBillBody(query: URLSearchParams, over: Record<string, unknown> = {}) {
  const bill = clubBillBody(over);
  const voucherId = query.get("voucherId");
  const found = (bill.vouchers as { id: string; valueSen: number }[]).find((v) => v.id === voucherId);
  const voucher = found ? { id: found.id, valueSen: found.valueSen } : null;
  const points = Number(query.get("points") ?? 0);
  const pointsValueSen = points * bill.pointsRule.senPerPoint;
  const amountDueSen = bill.amountDueSen - (voucher?.valueSen ?? 0) - pointsValueSen;
  return { ...bill, chosen: { voucher, points, pointsValueSen, amountDueSen } };
}

// the counter's bill read: priced as above, less the payments typed so far
export function counterBillBody(query: URLSearchParams, over: Record<string, unknown> = {}, payments: unknown[] = []) {
  const bill = pricedBillBody(query, over);
  const typed = query.getAll("paying").reduce((sum, sen) => sum + Number(sen), 0);
  return { bill, payments, leftToPaySen: bill.chosen.amountDueSen - typed };
}

export const voucherBody = (over: Record<string, unknown> = {}) => ({
  id: VOUCHER,
  kind: "reward",
  name: names("RM20 off detailing", "Diskaun RM20 dandanan", "精致护理减RM20"),
  covers: { valueSen: 2000 },
  expiresAt: "2027-03-01T04:00:00.000Z",
  valueSen: 2000,
  maxPoints: 3060,
  ...over,
});

export const paymentBody = (over: Record<string, unknown> = {}) => ({
  id: PAYMENT[0],
  kind: "deposit",
  channel: "online",
  method: "duitnow_qr",
  amountSen: 10000,
  status: "succeeded",
  paidAt: myt("2026-12-12", "08:05"),
  voidReason: null,
  ...over,
});

const person = (pid: string, name: string) => ({ id: pid, name });
export const STAFF = {
  amir: person(AMIR, "Amir"),
  hafiz: person(HAFIZ, "Hafiz"),
  siewLing: person(SIEW_LING, "Siew Ling"),
  owner: person(OWNER, "Owner (demo)"),
  nadia: person(NADIA, "Nadia"),
};

export const eventBody = (kind: string, at: string, by: { id: string; name: string } | null, over = {}) => ({
  kind,
  at: myt("2026-12-12", at),
  by,
  step: null,
  note: null,
  detailer: null,
  agreedWork: null,
  extendedTo: null,
  photo: null,
  ...over,
});

const MANAGER_CAN = {
  qc: true,
  assign: true,
  extend: true,
  handleProblem: true,
  checkout: true,
  voidPayment: true,
  collect: true,
};
export const FRONT_DESK_CAN = { ...MANAGER_CAN, qc: false, assign: false };

// Ahmad's Civic at QC, as the Branch Manager sees it
export function staffJobBody(over: Record<string, unknown> = {}) {
  return {
    id: JOB,
    code: "JQ7K2M9X",
    step: "qc",
    branch: { id: CHERAS, code: "chr", name: names("Cheras", "Cheras", "蕉赖") },
    bay: { id: id(1301), code: "G2" },
    start: myt("2026-12-12", "10:00"),
    end: myt("2026-12-12", "20:30"),
    bookingCode: "BK7Q2M",
    customer: { id: AHMAD, name: "Ahmad Rizal" },
    vehicle: { id: CIVIC, plate: "WXY 8812", make: "Honda", model: "Civic FE" },
    sizeClass: "M",
    mileageKm: 42000,
    damageNotes: "Scratch on the rear bumper",
    detailer: STAFF.amir,
    steps: [
      { step: "checked_in", at: myt("2026-12-12", "10:04") },
      { step: "in_progress", at: myt("2026-12-12", "10:12") },
      { step: "qc", at: myt("2026-12-12", "20:10") },
    ],
    extensions: [],
    photos: [photoBody(0), photoBody(1), photoBody(2, "job_progress")],
    agreedWork: [agreedWorkBody({ status: "agreed", approval: "price_down" })],
    payments: [paymentBody()],
    timeline: [
      eventBody("step", "10:04", STAFF.nadia, { step: "checked_in" }),
      eventBody("agreed_work", "10:08", STAFF.nadia, { agreedWork: { action: "sent", version: 1, approval: null } }),
      eventBody("assign", "10:12", STAFF.nadia, { detailer: STAFF.amir }),
      eventBody("step", "10:12", STAFF.nadia, { step: "in_progress" }),
      eventBody("photo", "14:00", STAFF.amir, { photo: "job_progress" }),
      eventBody("step", "20:10", STAFF.amir, { step: "qc" }),
    ],
    openProblems: [],
    detailers: [STAFF.amir, STAFF.hafiz],
    approvers: [STAFF.owner, STAFF.siewLing],
    can: MANAGER_CAN,
    refund: null,
    amountDueSen: null,
    overpaidSen: 0,
    ...over,
  };
}
