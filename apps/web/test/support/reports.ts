import type { Json } from "@/lib/club";

// shaped like the Reports endpoints on story morning, with made-up numbers
const id = (n: number) => `0193b6c0-0000-7000-8000-${String(n).padStart(12, "0")}`;

export const BRANCH = { chr: id(901), kd: id(902), okr: id(903) } as const;

const name = (en: string, zh: string) => ({ en, ms: en, "zh-CN": zh });
export const BRANCHES = [
  { id: BRANCH.chr, code: "CHR", name: name("Cheras", "蕉赖"), doesFilm: true },
  { id: BRANCH.kd, code: "KD", name: name("Kota Damansara", "哥打白沙罗"), doesFilm: false },
  { id: BRANCH.okr, code: "OKR", name: name("Old Klang Road", "旧巴生路"), doesFilm: false },
];
const ref = (b: (typeof BRANCHES)[number]) => ({ id: b.id, code: b.code, name: b.name });

// the Demo Clock on story morning
export const CLOCK = { now: "2026-12-12T00:00:00.000Z" };
const AS_OF = "2026-12-12T08:00:00+08:00";

const COMPANY = {
  wga: { id: id(951), code: "wg_automotives" as const, name: "Wheelersgate Automotives" },
  wgd: { id: id(952), code: "wg_detailing" as const, name: "WG Detailing" },
};

const sums = (paidSen: number, refundedSen: number, voidedSen: number, replacementSen: number) => ({
  paidSen,
  refundedSen,
  netSen: paidSen - refundedSen,
  voidedSen,
  replacementSen,
});

export function paymentsBody(): Json<"/api/admin/reports/payments", "get"> {
  return {
    from: "2026-11-12",
    to: "2026-12-11",
    asOf: AS_OF,
    live: false,
    branches: [
      {
        branch: ref(BRANCHES[0]!),
        methods: [
          { method: "duitnow_qr", ...sums(1_234_56, 50_00, 0, 0) },
          { method: "credit_card", ...sums(997_50, 0, 400_00, 400_00) },
        ],
        totals: sums(2_232_06, 50_00, 400_00, 400_00),
        voids: [
          {
            jobCode: "JB1001",
            voided: {
              id: id(3001),
              paidAt: "2026-12-10T15:20:00+08:00",
              method: "credit_card",
              amountSen: 400_00,
              reason: "Card charged twice",
              voidedBy: "Siew Ling",
              approvedBy: "Owner (demo)",
            },
            replacement: {
              id: id(3002),
              paidAt: "2026-12-10T15:31:00+08:00",
              method: "credit_card",
              amountSen: 400_00,
              status: "succeeded",
            },
          },
        ],
      },
      {
        branch: ref(BRANCHES[1]!),
        methods: [{ method: "debit_card", ...sums(800_00, 0, 0, 0) }],
        totals: sums(800_00, 0, 0, 0),
        voids: [],
      },
      // the API sends every Branch in scope, money or not
      { branch: ref(BRANCHES[2]!), methods: [], totals: sums(0, 0, 0, 0), voids: [] },
    ],
    // not quite what the Branches add up to, so a sum in the browser would show
    methods: [
      { method: "duitnow_qr", ...sums(1_234_57, 50_00, 0, 0) },
      { method: "debit_card", ...sums(800_00, 0, 0, 0) },
      { method: "credit_card", ...sums(997_50, 0, 400_00, 400_00) },
    ],
    totals: sums(3_032_06, 50_00, 400_00, 400_00),
    noBranch: {
      methods: [{ method: "financing", ...sums(158_000_00, 0, 0, 0) }],
      totals: sums(158_000_00, 0, 0, 0),
    },
  };
}

// a range with nothing in it, as the API sends it for every Branch
export function emptyPaymentsBody(): Json<"/api/admin/reports/payments", "get"> {
  const zero = sums(0, 0, 0, 0);
  return {
    ...paymentsBody(),
    branches: BRANCHES.map((b) => ({ branch: ref(b), methods: [], totals: zero, voids: [] })),
    methods: [],
    totals: zero,
    noBranch: { methods: [], totals: zero },
  };
}

export function emptyNoShowsBody(): Json<"/api/admin/reports/no-shows", "get"> {
  const zero = { noShows: 0, depositsKeptSen: 0, depositsRefundedSen: 0 };
  return {
    ...noShowsBody(),
    branches: BRANCHES.map((b) => ({ branch: ref(b), ...zero })),
    totals: zero,
  };
}

export function noShowsBody(): Json<"/api/admin/reports/no-shows", "get"> {
  return {
    from: "2026-11-12",
    to: "2026-12-11",
    asOf: AS_OF,
    live: false,
    branches: [
      { branch: ref(BRANCHES[0]!), noShows: 3, depositsKeptSen: 300_00, depositsRefundedSen: 50_00 },
      { branch: ref(BRANCHES[1]!), noShows: 1, depositsKeptSen: 0, depositsRefundedSen: 100_00 },
      { branch: ref(BRANCHES[2]!), noShows: 0, depositsKeptSen: 0, depositsRefundedSen: 0 },
    ],
    totals: { noShows: 4, depositsKeptSen: 300_00, depositsRefundedSen: 150_00 },
  };
}

export function crossCompanyBody(): Json<"/api/admin/reports/cross-company", "get"> {
  return {
    from: "2026-11-12",
    to: "2026-12-11",
    asOf: AS_OF,
    live: false,
    flows: [
      { from: COMPANY.wga, to: COMPANY.wgd, points: 3_650, sen: 182_50 },
      { from: COMPANY.wgd, to: COMPANY.wga, points: 0, sen: 0 },
    ],
  };
}

export function pointsMonthlyBody(): Json<"/api/admin/reports/points-monthly", "get"> {
  return {
    from: "2025-12",
    to: "2026-11",
    asOf: AS_OF,
    live: false,
    months: [
      { month: "2026-10", issued: 41_000, spent: 12_500, expired: 0, clawedBack: 0 },
      { month: "2026-11", issued: 43_210, spent: 15_000, expired: 2_000, clawedBack: 1_050 },
    ],
    totals: { issued: 84_210, spent: 27_500, expired: 2_000, clawedBack: 1_050 },
  };
}

export function pointsLiabilityBody(): Json<"/api/admin/reports/points-liability", "get"> {
  return {
    asOf: AS_OF,
    companies: [
      { company: COMPANY.wgd, points: 250_000, sen: 12_500_00 },
      { company: COMPANY.wga, points: 41_000, sen: 2_050_00 },
    ],
    totals: { points: 291_000, sen: 14_550_00 },
  };
}

export function pointsDebtBody(): Json<"/api/admin/reports/points-debt", "get"> {
  return { asOf: AS_OF, customers: 2, points: 1_550, sen: 77_50 };
}

type Payment = Json<"/api/admin/reports/takings", "get">["payments"][number];

const payment = (n: number, over: Partial<Payment>): Payment => ({
  id: id(n),
  paidAt: "2026-12-12T09:15:00+08:00",
  kind: "balance",
  channel: "counter",
  method: "duitnow_qr",
  amountSen: 0,
  status: "succeeded",
  netSen: 0,
  jobCode: null,
  bookingCode: null,
  voidReason: null,
  replacesPaymentId: null,
  replacedByPaymentId: null,
  refundsPaymentId: null,
  ...over,
});

const line = (
  channel: "counter" | "online",
  method: Payment["method"],
  paidSen = 0,
  refundedSen = 0,
  voidedSen = 0,
) => ({ channel, method, paidSen, refundedSen, voidedSen, netSen: paidSen - refundedSen });

export function takingsBody(branch = BRANCHES[0]!): Json<"/api/admin/reports/takings", "get"> {
  return {
    branch: ref(branch),
    date: "2026-12-12",
    asOf: AS_OF,
    lines: [
      line("counter", "duitnow_qr", 1_234_56, 0, 0),
      line("counter", "debit_card"),
      line("counter", "credit_card", 400_00, 0, 400_00),
      line("online", "duitnow_qr"),
      line("online", "fpx", 100_00, 30_00),
      line("online", "card"),
    ],
    payments: [
      payment(4001, {
        method: "duitnow_qr",
        amountSen: 1_234_56,
        netSen: 1_234_56,
        jobCode: "JB1001",
        paidAt: "2026-12-12T09:10:00+08:00",
      }),
      payment(4002, {
        method: "credit_card",
        amountSen: 400_00,
        status: "voided",
        netSen: 0,
        jobCode: "JB1002",
        voidReason: "Wrong amount keyed",
        replacedByPaymentId: id(4003),
        paidAt: "2026-12-12T10:00:00+08:00",
      }),
      payment(4003, {
        method: "credit_card",
        amountSen: 400_00,
        netSen: 400_00,
        jobCode: "JB1002",
        replacesPaymentId: id(4002),
        paidAt: "2026-12-12T10:05:00+08:00",
      }),
      payment(4004, {
        kind: "deposit",
        channel: "online",
        method: "fpx",
        amountSen: 100_00,
        netSen: 100_00,
        bookingCode: "BK2001",
        paidAt: "2026-12-12T10:30:00+08:00",
      }),
      payment(4005, {
        kind: "refund",
        channel: "online",
        method: "fpx",
        amountSen: 30_00,
        netSen: -30_00,
        bookingCode: "BK2001",
        refundsPaymentId: id(4004),
        paidAt: "2026-12-12T11:00:00+08:00",
      }),
    ],
    totals: { paidSen: 1_734_56, refundedSen: 30_00, voidedSen: 400_00, netSen: 1_704_56 },
  };
}

export function noTakingsBody(): Json<"/api/admin/reports/takings", "get"> {
  return {
    ...takingsBody(),
    lines: takingsBody().lines.map((l) => ({ ...l, paidSen: 0, refundedSen: 0, voidedSen: 0, netSen: 0 })),
    payments: [],
    totals: { paidSen: 0, refundedSen: 0, voidedSen: 0, netSen: 0 },
  };
}
