import type { Dashboard } from "@/components/admin/dashboard/types";

// shaped like GET /api/admin/dashboard on story morning, with made-up numbers
export const BRANCH = {
  chr: "0193b6c0-0000-7000-8000-000000000901",
  kd: "0193b6c0-0000-7000-8000-000000000902",
  okr: "0193b6c0-0000-7000-8000-000000000903",
} as const;

const months = Array.from({ length: 13 }, (_, i) => {
  const d = new Date(Date.UTC(2025, 11 + i, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
});

const emptyDay = (date: string): Dashboard["today"] => ({
  date,
  branches: [],
  noBranch: { takings: [], netSen: 0 },
  netSen: 0,
});

export function dashboardBody(): Dashboard {
  return {
    asOf: "2026-12-12T00:00:00.000Z",
    branches: [
      { id: BRANCH.chr, code: "chr", name: "Cheras" },
      { id: BRANCH.kd, code: "kd", name: "Kota Damansara" },
      { id: BRANCH.okr, code: "okr", name: "Old Klang Road" },
    ],
    today: {
      date: "2026-12-12",
      branches: [
        {
          branchId: BRANCH.chr,
          closed: false,
          bookings: 7,
          jobsCollected: 0,
          bayMinutesBooked: 780,
          bayMinutesOpen: 3300,
          bayUsePercent: 24,
          takings: [],
          netSen: 0,
        },
        {
          branchId: BRANCH.kd,
          closed: false,
          bookings: 5,
          jobsCollected: 0,
          bayMinutesBooked: 600,
          bayMinutesOpen: 3000,
          bayUsePercent: 20,
          takings: [],
          netSen: 0,
        },
        {
          branchId: BRANCH.okr,
          closed: false,
          bookings: 3,
          jobsCollected: 0,
          bayMinutesBooked: 330,
          bayMinutesOpen: 2640,
          bayUsePercent: 13,
          takings: [],
          netSen: 0,
        },
      ],
      noBranch: { takings: [], netSen: 0 },
      netSen: 0,
    },
    yesterday: {
      date: "2026-12-11",
      branches: [
        {
          branchId: BRANCH.chr,
          closed: false,
          bookings: 9,
          jobsCollected: 8,
          bayMinutesBooked: 1500,
          bayMinutesOpen: 3300,
          bayUsePercent: 45,
          takings: [
            { method: "duitnow_qr", sen: 123456, paidSen: 128456, refundedSen: 5000, voidedSen: 0, replacementSen: 0 },
            {
              method: "credit_card",
              sen: 99750,
              paidSen: 99750,
              refundedSen: 0,
              voidedSen: 40000,
              replacementSen: 40000,
            },
          ],
          netSen: 223206,
        },
        {
          branchId: BRANCH.kd,
          closed: true,
          bookings: 0,
          jobsCollected: 0,
          bayMinutesBooked: 0,
          bayMinutesOpen: 0,
          bayUsePercent: null,
          takings: [],
          netSen: 0,
        },
        {
          branchId: BRANCH.okr,
          closed: false,
          bookings: 4,
          jobsCollected: 4,
          bayMinutesBooked: 720,
          bayMinutesOpen: 2640,
          bayUsePercent: 27,
          takings: [{ method: "fpx", sen: 61000, paidSen: 61000, refundedSen: 0, voidedSen: 0, replacementSen: 0 }],
          netSen: 61000,
        },
      ],
      noBranch: {
        takings: [
          { method: "financing", sen: 15800000, paidSen: 15800000, refundedSen: 0, voidedSen: 0, replacementSen: 0 },
        ],
        netSen: 15800000,
      },
      netSen: 16084206,
    },
    noShows: {
      from: "2026-12-07",
      to: "2026-12-12",
      branches: [
        { branchId: BRANCH.chr, noShows: 2, depositsKeptSen: 20000, depositsRefundedSen: 0 },
        { branchId: BRANCH.kd, noShows: 1, depositsKeptSen: 10000, depositsRefundedSen: 0 },
        { branchId: BRANCH.okr, noShows: 0, depositsKeptSen: 0, depositsRefundedSen: 0 },
      ],
    },
    pointsOwed: {
      companies: [
        {
          companyId: "0193b6c0-0000-7000-8000-000000000801",
          code: "wg_automotives",
          name: "Wheelersgate Automotives",
          points: 41000,
          sen: 205000,
        },
        {
          companyId: "0193b6c0-0000-7000-8000-000000000802",
          code: "wg_detailing",
          name: "WG Detailing",
          points: 250000,
          sen: 1250000,
        },
      ],
      flows: [
        { from: "wg_automotives", to: "wg_detailing", points: 3650 },
        { from: "wg_detailing", to: "wg_automotives", points: 1200 },
      ],
    },
    revenue: {
      months: months.map((month, i) => ({
        month,
        sen: 8_800_000 + i * 10_000,
        branches: [
          {
            branchId: BRANCH.chr,
            sen: 4_000_000 + i * 10_000,
            jobs: 160,
            services: [
              { code: "fine_polish", sen: 2_500_000 + i * 10_000 },
              { code: "car_wash", sen: 1_500_000 },
            ],
          },
          { branchId: BRANCH.kd, sen: 3_000_000, jobs: 120, services: [{ code: "full_ppf", sen: 3_000_000 }] },
          { branchId: BRANCH.okr, sen: 1_800_000, jobs: 70, services: [{ code: "car_wash", sen: 1_800_000 }] },
        ],
      })),
      totals: {
        sen: 115_180_000,
        branches: [
          { branchId: BRANCH.chr, sen: 52_780_000 },
          { branchId: BRANCH.kd, sen: 39_000_000 },
          { branchId: BRANCH.okr, sen: 23_400_000 },
        ],
      },
    },
    baysAndJobs: {
      month: "2026-12",
      branches: [
        {
          branchId: BRANCH.chr,
          bayMinutesBooked: 20000,
          bayMinutesOpen: 36300,
          bayUsePercent: 55,
          jobsCollected: 140,
          open: [{ step: "in_progress", jobs: 2 }],
        },
        {
          branchId: BRANCH.kd,
          bayMinutesBooked: 15000,
          bayMinutesOpen: 33000,
          bayUsePercent: 45,
          jobsCollected: 110,
          open: [],
        },
        {
          branchId: BRANCH.okr,
          bayMinutesBooked: 9000,
          bayMinutesOpen: 29040,
          bayUsePercent: 31,
          jobsCollected: 60,
          open: [],
        },
      ],
    },
    customers: {
      month: "2026-12",
      new: 18,
      returning: 95,
      perTier: { silver: 312, gold: 64, platinum: 20, black: 4 },
      top: [
        {
          customerId: "0193b6c0-0000-7000-8000-000000000301",
          name: "Lim Kah Wai",
          tier: "black",
          paidSen: 3_210_000,
        },
        {
          customerId: "0193b6c0-0000-7000-8000-000000000302",
          name: "Nurul Aina",
          tier: "platinum",
          paidSen: 1_800_000,
        },
      ],
    },
    club: {
      month: "2026-12",
      thisMonth: { issued: 52000, spent: 18000, expired: 0, clawedBack: 400 },
      sinceStart: { issued: 1_900_000, spent: 1_500_000, expired: 57000, clawedBack: 2000 },
      outstanding: { points: 291000, sen: 1_455_000 },
    },
    showroom: {
      listings: { draft: 0, available: 6, reserved: 2, sold: 4 },
      stockValueSen: 152_000_000,
      openEnquiries: 3,
      months: months.map((month) => ({
        month,
        sales: month === "2026-03" ? 1 : 0,
        sen: month === "2026-03" ? 15_800_000 : 0,
      })),
    },
  };
}

export type DashboardBody = ReturnType<typeof dashboardBody>;

// a business with nothing in it yet
export function emptyDashboardBody(): Dashboard {
  return {
    ...dashboardBody(),
    branches: [],
    today: emptyDay("2026-12-12"),
    yesterday: emptyDay("2026-12-11"),
    noShows: { from: "2026-12-07", to: "2026-12-12", branches: [] },
    pointsOwed: { companies: [], flows: [] },
    revenue: { months: months.map((month) => ({ month, sen: 0, branches: [] })), totals: { sen: 0, branches: [] } },
    baysAndJobs: { month: "2026-12", branches: [] },
    customers: {
      month: "2026-12",
      new: 0,
      returning: 0,
      perTier: { silver: 0, gold: 0, platinum: 0, black: 0 },
      top: [],
    },
    club: {
      month: "2026-12",
      thisMonth: { issued: 0, spent: 0, expired: 0, clawedBack: 0 },
      sinceStart: { issued: 0, spent: 0, expired: 0, clawedBack: 0 },
      outstanding: { points: 0, sen: 0 },
    },
    showroom: {
      listings: { draft: 0, available: 0, reserved: 0, sold: 0 },
      stockValueSen: 0,
      openEnquiries: 0,
      months: months.map((month) => ({ month, sales: 0, sen: 0 })),
    },
  };
}

export const CATALOGUE = {
  services: [
    ["fine_polish", "Fine Polish", "Pengilatan Halus", "精细抛光"],
    ["car_wash", "Car Wash", "Cucian Kereta", "洗车"],
    ["full_ppf", "Full Car PPF", "PPF Penuh", "全车漆面保护膜"],
  ].map(([code, en, ms, zh], i) => ({
    id: `0193b6c0-0000-7000-8000-00000000070${i}`,
    code,
    name: { en, ms, "zh-CN": zh },
    bayType: "general",
    pricing: "size_class",
    isAddOn: false,
    rates: [],
  })),
};
