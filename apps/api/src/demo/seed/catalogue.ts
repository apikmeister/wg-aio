import { SETTING_DEFAULTS } from "../../settings.js";
import type { Rows } from "./rows.js";
import { at, seedId } from "./util.js";

// Branches, hours, prices and the Warranty are WG Detailing's published ones. Phones are fake.

export const COMPANY = {
  detailing: seedId("company:wg_detailing"),
  automotives: seedId("company:wg_automotives"),
} as const;

export type BranchCode = "kd" | "chr" | "okr";
export type BayType = "wash" | "general" | "film";
export type Size = "S" | "M" | "L" | "XL";

type Hours = { open: string; close: string } | null;
const daily = (open: string, close: string): Hours[] => Array.from({ length: 7 }, () => ({ open, close }));

export const BRANCHES: Record<
  BranchCode,
  { id: string; name: string; hours: Hours[]; bays: [string, BayType][]; doesFilm: boolean }
> = {
  kd: {
    id: seedId("branch:kd"),
    name: "Kota Damansara",
    hours: [null, ...Array.from({ length: 6 }, () => ({ open: "09:30", close: "18:00" }))],
    bays: [
      ["W1", "wash"],
      ["G1", "general"],
      ["G2", "general"],
      ["G3", "general"],
      ["F1", "film"],
    ],
    doesFilm: true,
  },
  chr: {
    id: seedId("branch:chr"),
    name: "Cheras",
    hours: daily("10:00", "21:00"),
    bays: [
      ["W1", "wash"],
      ["W2", "wash"],
      ["G1", "general"],
      ["G2", "general"],
      ["F1", "film"],
    ],
    doesFilm: true,
  },
  okr: {
    id: seedId("branch:okr"),
    name: "Old Klang Road",
    hours: daily("10:00", "21:00"),
    bays: [
      ["W1", "wash"],
      ["W2", "wash"],
      ["G1", "general"],
      ["G2", "general"],
    ],
    doesFilm: false,
  },
};

export const bayId = (branch: BranchCode, code: string) => seedId(`bay:${branch}:${code}`);

export type ServiceCode =
  | "premium_car_wash"
  | "hydro_sealant"
  | "basic_polish"
  | "fine_polish"
  | "ceramic_coating"
  | "headlight_restoration"
  | "glass_watermark"
  | "leather_cleaning"
  | "fabric_cleaning"
  | "dashboard_trim_carpet"
  | "sanitising"
  | "inspection_visit"
  | "partial_ppf"
  | "full_ppf"
  | "headlight_mirror_ppf"
  | "window_film";

type ServiceDef = {
  name: { en: string; ms: string; "zh-CN": string };
  bayType: BayType;
  // RM and minutes per Size Class; none for Quotation pricing
  rm?: [number, number, number, number];
  // the published "from" price in RM, for some Quotation Services
  from?: number;
  min?: [number, number, number, number];
  addon?: ServiceCode[];
  family?: string;
  isWash?: boolean;
  care?: boolean;
  warranty?: boolean;
  online?: boolean;
};

export const SERVICES: Record<ServiceCode, ServiceDef> = {
  premium_car_wash: {
    name: { en: "Premium Car Wash", ms: "Cucian Kereta Premium", "zh-CN": "高级洗车" },
    bayType: "wash",
    rm: [23, 30, 35, 40],
    min: [30, 30, 60, 60],
    isWash: true,
    online: true,
  },
  hydro_sealant: {
    name: { en: "Hydro Sealant", ms: "Hydro Sealant", "zh-CN": "疏水镀膜" },
    bayType: "wash",
    rm: [35, 40, 45, 50],
    min: [30, 30, 30, 30],
    addon: ["premium_car_wash"],
    online: true,
  },
  basic_polish: {
    name: { en: "Basic Polish", ms: "Polish Asas", "zh-CN": "基础抛光" },
    bayType: "general",
    rm: [230, 260, 310, 390],
    min: [180, 210, 240, 300],
    family: "polish",
    online: true,
  },
  fine_polish: {
    name: { en: "Fine Polish", ms: "Polish Halus", "zh-CN": "精细抛光" },
    bayType: "general",
    rm: [420, 520, 620, 780],
    min: [360, 420, 480, 600],
    family: "polish",
    online: true,
  },
  ceramic_coating: {
    name: { en: "Ceramic Coating", ms: "Salutan Seramik", "zh-CN": "陶瓷镀膜" },
    bayType: "general",
    rm: [430, 530, 630, 730],
    min: [180, 210, 240, 300],
    addon: ["basic_polish", "fine_polish"],
    care: true,
    online: true,
  },
  headlight_restoration: {
    name: { en: "Headlight Restoration & Coating", ms: "Pemulihan & Salutan Lampu", "zh-CN": "大灯翻新与镀膜" },
    bayType: "general",
    rm: [220, 240, 270, 320],
    min: [90, 90, 120, 120],
    online: true,
  },
  glass_watermark: {
    name: {
      en: "Glass Watermark Removal + Coating",
      ms: "Buang Kesan Air Kaca + Salutan",
      "zh-CN": "玻璃水印去除与镀膜",
    },
    bayType: "general",
    rm: [310, 380, 480, 580],
    min: [120, 150, 180, 210],
    online: true,
  },
  leather_cleaning: {
    name: { en: "Leather Cleaning & Treatment", ms: "Cucian & Rawatan Kulit", "zh-CN": "真皮清洁与护理" },
    bayType: "general",
    rm: [480, 580, 630, 660],
    min: [180, 210, 240, 270],
    online: true,
  },
  fabric_cleaning: {
    name: { en: "Fabric Cleaning & Treatment", ms: "Cucian & Rawatan Fabrik", "zh-CN": "织物清洁与护理" },
    bayType: "general",
    rm: [550, 650, 750, 850],
    min: [240, 270, 300, 360],
    online: true,
  },
  dashboard_trim_carpet: {
    name: {
      en: "Dashboard / Door Trim / Carpet Clean & Protect",
      ms: "Cucian & Perlindungan Papan Pemuka / Pintu / Karpet",
      "zh-CN": "仪表台 / 门板 / 地毯清洁与保护",
    },
    bayType: "general",
    rm: [380, 440, 490, 550],
    min: [120, 150, 180, 180],
    online: true,
  },
  sanitising: {
    name: { en: "Sanitising Treatment", ms: "Rawatan Sanitasi", "zh-CN": "杀菌消毒" },
    bayType: "general",
    rm: [50, 60, 70, 80],
    min: [30, 30, 30, 30],
    online: true,
  },
  inspection_visit: {
    name: { en: "Inspection Visit", ms: "Lawatan Pemeriksaan", "zh-CN": "检查预约" },
    bayType: "general",
    rm: [0, 0, 0, 0],
    min: [30, 30, 30, 30],
  },
  partial_ppf: {
    name: { en: "Partial PPF", ms: "PPF Separa", "zh-CN": "局部漆面保护膜" },
    bayType: "film",
    from: 1599,
    warranty: true,
  },
  full_ppf: {
    name: { en: "Full Car PPF", ms: "PPF Penuh", "zh-CN": "全车漆面保护膜" },
    bayType: "film",
    from: 2999,
    warranty: true,
  },
  headlight_mirror_ppf: {
    name: { en: "Headlights & Side Mirrors PPF", ms: "PPF Lampu & Cermin Sisi", "zh-CN": "大灯与后视镜保护膜" },
    bayType: "film",
    from: 399,
    warranty: true,
  },
  window_film: {
    name: { en: "Window Film", ms: "Filem Tingkap", "zh-CN": "车窗隔热膜" },
    bayType: "film",
    warranty: true,
  },
};

export const serviceId = (code: ServiceCode) => seedId(`service:${code}`);
const SIZE_INDEX: Record<Size, number> = { S: 0, M: 1, L: 2, XL: 3 };
export const priceSen = (code: ServiceCode, size: Size) => SERVICES[code].rm![SIZE_INDEX[size]]! * 100;
export const minutes = (code: ServiceCode, size: Size) => SERVICES[code].min![SIZE_INDEX[size]]!;

const FILM_CODES: ServiceCode[] = ["partial_ppf", "full_ppf", "headlight_mirror_ppf", "window_film"];
const BAY_WEIGHT: Record<BayType, number> = { wash: 0, general: 1, film: 2 };
// a Booking's lines share one Bay, so it needs the heaviest type any line needs
export const bayTypeFor = (codes: ServiceCode[]): BayType =>
  codes.map((c) => SERVICES[c].bayType).reduce((a, b) => (BAY_WEIGHT[b] > BAY_WEIGHT[a] ? b : a), "wash");
export const baysThatTake = (need: BayType): BayType[] =>
  (["wash", "general", "film"] as const).filter((t) => BAY_WEIGHT[t] >= BAY_WEIGHT[need]);

// Malaysian national holidays plus the Kuala Lumpur and Selangor state ones (KD is in Selangor)
const KL = ["chr", "okr"] as const;
const SELANGOR = ["kd"] as const;
const HOLIDAYS: [string, string, readonly BranchCode[] | null][] = [
  ["2026-01-01", "New Year's Day", null],
  ["2026-02-01", "Thaipusam; Federal Territory Day", null],
  ["2026-02-02", "Thaipusam (replacement)", null],
  ["2026-02-17", "Chinese New Year", null],
  ["2026-02-18", "Chinese New Year (second day)", null],
  ["2026-03-07", "Nuzul Al-Quran", null],
  ["2026-03-20", "Hari Raya Aidilfitri", null],
  ["2026-03-21", "Hari Raya Aidilfitri (second day)", null],
  ["2026-05-01", "Labour Day", null],
  ["2026-05-27", "Hari Raya Haji", null],
  ["2026-05-31", "Wesak Day", null],
  ["2026-06-01", "Agong's Birthday", null],
  ["2026-06-17", "Awal Muharram", null],
  ["2026-08-26", "Maulidur Rasul", null],
  ["2026-08-31", "Merdeka Day", null],
  ["2026-09-16", "Malaysia Day", null],
  ["2026-11-08", "Deepavali", null],
  ["2026-11-09", "Deepavali (replacement)", null],
  ["2026-12-11", "Sultan of Selangor's Birthday", SELANGOR],
  ["2026-12-25", "Christmas Day", null],
  ["2027-01-01", "New Year's Day", null],
  ["2027-01-22", "Thaipusam", null],
  ["2027-02-01", "Federal Territory Day", KL],
  ["2027-02-06", "Chinese New Year", null],
  ["2027-02-07", "Chinese New Year (second day)", null],
  ["2027-02-08", "Chinese New Year (replacement)", null],
  ["2027-02-24", "Nuzul Al-Quran", null],
  ["2027-03-10", "Hari Raya Aidilfitri", null],
  ["2027-03-11", "Hari Raya Aidilfitri (second day)", null],
  ["2027-05-01", "Labour Day", null],
  ["2027-05-17", "Hari Raya Haji", null],
  ["2027-05-20", "Wesak Day", null],
  ["2027-06-06", "Awal Muharram", null],
  ["2027-06-07", "Agong's Birthday", null],
  ["2027-08-15", "Maulidur Rasul", null],
  ["2027-08-16", "Maulidur Rasul (replacement)", null],
  ["2027-08-31", "Merdeka Day", null],
  ["2027-09-16", "Malaysia Day", null],
  ["2027-10-28", "Deepavali", null],
  ["2027-12-11", "Sultan of Selangor's Birthday", SELANGOR],
  ["2027-12-25", "Christmas Day", null],
];

// days the seed's own history skips, before the seeded holiday list starts
const EARLIER_CLOSED = new Set(["2025-12-25"]);

export function isOpen(branch: BranchCode, day: string) {
  if (EARLIER_CLOSED.has(day)) return false;
  if (!BRANCHES[branch].hours[new Date(`${day}T00:00:00Z`).getUTCDay()]) return false;
  return !HOLIDAYS.some(([d, , only]) => d === day && (!only || only.includes(branch)));
}

export function hoursOn(branch: BranchCode, day: string) {
  if (!isOpen(branch, day)) return undefined;
  const h = BRANCHES[branch].hours[new Date(`${day}T00:00:00Z`).getUTCDay()]!;
  return { open: at(day, h.open), close: at(day, h.close) };
}

const tr = (en: string) => ({ en, ms: en, "zh-CN": en });

export const SETTINGS: Record<string, unknown> = {
  ...SETTING_DEFAULTS,
  "earn.detailing_points_per_rm": 1,
  "earn.car_rm_per_point": 100,
  "spend.points_per_rm": 20,
  "spend.step": 20,
  "spend.min": 100,
  "lock.car_days": 14,
  "car_discount.cap_sen": 200000,
  "voucher.months": 6,
  "voucher_return.days": 90,
  // the script books 10:00 after an 08:00 reset; 90 minutes' notice keeps 10:00 bookable for half an hour
  "booking.lead_minutes": 90,
};

export const TERMS_V1 = seedId("terms:1");
export const TERMS_V2 = seedId("terms:2");
const TERMS_V2_PUBLISHED = at("2026-12-01", "09:00");

// the Booking Terms in force at a moment
export const termsAt = (when: Date) => (when >= TERMS_V2_PUBLISHED ? TERMS_V2 : TERMS_V1);

export const REWARD = {
  detailing20: seedId("reward:detailing-rm20"),
  freeWash: seedId("reward:free-wash"),
  car500: seedId("reward:car-rm500"),
  car1000: seedId("reward:car-rm1000"),
} as const;

const KD_ADDRESS = "No. 2, Jalan PJU 3/43, Sunway Damansara Technology Park, 47810 Petaling Jaya";
const mapsSearch = (address: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

export function addCatalogue(rows: Rows) {
  rows.company.push(
    {
      id: COMPANY.detailing,
      code: "wg_detailing",
      legalName: "WG Detailing Sdn Bhd",
      displayName: "WG Detailing",
    },
    {
      id: COMPANY.automotives,
      code: "wg_automotives",
      legalName: "Wheelersgate Automotives (M) Sdn Bhd",
      displayName: "Wheelersgate Automotives",
      // the showroom shares the Kota Damansara Branch's address
      phone: "+601100000404",
      address: tr(KD_ADDRESS),
      mapUrl: mapsSearch(KD_ADDRESS),
    },
  );

  const branchRows = {
    kd: {
      address: KD_ADDRESS,
      phone: "+601100000101",
      appointmentRecommended: true,
    },
    chr: {
      address: "Shell Taman Connaught, No. 2962, Lot 18113, Lebuhraya Timur-Barat, 56000 Kuala Lumpur",
      phone: "+601100000202",
      appointmentRecommended: false,
    },
    okr: {
      address: "Shell 3rd Mile, 175-1, Batu 3 3/4, Jalan Klang Lama, 58000 Kuala Lumpur",
      phone: "+601100000303",
      appointmentRecommended: false,
    },
  } as const;

  for (const code of ["kd", "chr", "okr"] as const) {
    const b = BRANCHES[code];
    const extra = branchRows[code];
    rows.branch.push({
      id: b.id,
      companyId: COMPANY.detailing,
      code,
      name: tr(b.name),
      address: tr(extra.address),
      phone: extra.phone,
      mapUrl: mapsSearch(extra.address),
      appointmentRecommended: extra.appointmentRecommended,
      doesFilm: b.doesFilm,
    });
    b.hours.forEach((h, weekday) =>
      rows.branchHours.push({ branchId: b.id, weekday, opensAt: h?.open ?? null, closesAt: h?.close ?? null }),
    );
    for (const [bay, type] of b.bays)
      rows.bay.push({ id: bayId(code, bay), branchId: b.id, code: bay, type, active: true });
    for (const service of Object.keys(SERVICES) as ServiceCode[]) {
      const film = FILM_CODES.includes(service) || service === "inspection_visit";
      if (film && !b.doesFilm) continue;
      rows.branchService.push({ branchId: b.id, serviceId: serviceId(service) });
    }
  }

  for (const [date, name, only] of HOLIDAYS) {
    for (const branch of only ?? [null]) {
      rows.closedDate.push({
        id: seedId(`closed:${date}:${branch ?? "all"}`),
        branchId: branch ? BRANCHES[branch].id : null,
        date,
        kind: "public_holiday",
        reason: tr(name),
      });
    }
  }

  const codes = Object.keys(SERVICES) as ServiceCode[];
  codes.forEach((code, sort) => {
    const d = SERVICES[code];
    rows.service.push({
      id: serviceId(code),
      code,
      name: d.name,
      bayType: d.bayType,
      pricing: d.rm ? "size_class" : "quotation",
      isAddon: !!d.addon,
      requiresAnyOf: d.addon?.map(serviceId) ?? null,
      family: d.family ?? null,
      isWash: !!d.isWash,
      startsCareReminder: !!d.care,
      givesWarranty: !!d.warranty,
      bookableOnline: !!d.online,
      fromSen: d.from ? d.from * 100 : null,
      sort,
    });
    if (!d.rm) return;
    (["S", "M", "L", "XL"] as const).forEach((size) =>
      rows.serviceRate.push({
        serviceId: serviceId(code),
        sizeClass: size,
        priceSen: priceSen(code, size),
        durationMin: minutes(code, size),
      }),
    );
  });

  for (const [key, value] of Object.entries(SETTINGS)) rows.setting.push({ key, value });

  rows.bookingTermsVersion.push({
    id: TERMS_V1,
    version: 1,
    body: {
      en: "Your Deposit is refunded if you cancel or reschedule at least 24 hours before your slot. Inside 24 hours, or if you don't come, it's kept.",
      ms: "Deposit anda dipulangkan jika anda membatalkan atau menukar masa sekurang-kurangnya 24 jam sebelum slot anda. Dalam tempoh 24 jam, atau jika anda tidak hadir, deposit tidak dipulangkan.",
      "zh-CN": "如在预约时间至少 24 小时前取消或改期，订金将全额退还。24 小时内取消或未到场，订金不予退还。",
    },
    cutoffHours: 24,
    depositRule: { refundBeforeCutoff: true, keepInsideCutoff: true, keepOnNoShow: true },
    publishedAt: at("2025-11-01", "09:00"),
  });
  // reworded on 1 Dec, so a Member last seen in November accepts them again
  rows.bookingTermsVersion.push({
    id: TERMS_V2,
    version: 2,
    body: {
      en: "Your Deposit is refunded if you cancel or reschedule at least 24 hours before your slot. Inside 24 hours, or if you don't come, it's kept. An unpaid Deposit releases the slot after 15 minutes.",
      ms: "Deposit anda dipulangkan jika anda membatalkan atau menukar masa sekurang-kurangnya 24 jam sebelum slot anda. Dalam tempoh 24 jam, atau jika anda tidak hadir, deposit tidak dipulangkan. Slot dilepaskan jika deposit tidak dibayar dalam 15 minit.",
      "zh-CN":
        "如在预约时间至少 24 小时前取消或改期，订金将全额退还。24 小时内取消或未到场，订金不予退还。订金未在 15 分钟内支付，预约时段将被释放。",
    },
    cutoffHours: 24,
    depositRule: { refundBeforeCutoff: true, keepInsideCutoff: true, keepOnNoShow: true },
    publishedAt: TERMS_V2_PUBLISHED,
  });

  rows.reward.push(
    {
      id: REWARD.detailing20,
      companyId: COMPANY.detailing,
      name: { en: "RM20 off detailing", ms: "Diskaun RM20 untuk detailing", "zh-CN": "美容服务立减 RM20" },
      description: {
        en: "One Voucher worth RM20 at any WG Detailing branch.",
        ms: "Satu Baucar bernilai RM20 di mana-mana cawangan WG Detailing.",
        "zh-CN": "一张价值 RM20 的优惠券，可在任何 WG Detailing 分行使用。",
      },
      pointsCost: 400,
      voucherValueSen: 2000,
      active: true,
    },
    {
      id: REWARD.freeWash,
      companyId: COMPANY.detailing,
      name: { en: "Free Premium Car Wash", ms: "Cucian Kereta Premium Percuma", "zh-CN": "免费高级洗车" },
      description: {
        en: "One Premium Car Wash, any Size Class.",
        ms: "Satu Cucian Kereta Premium, untuk semua Kelas Saiz.",
        "zh-CN": "一次高级洗车，任何车型尺寸均可。",
      },
      pointsCost: 800,
      serviceId: serviceId("premium_car_wash"),
      active: true,
    },
    {
      id: REWARD.car500,
      companyId: COMPANY.automotives,
      name: { en: "RM500 off your next car", ms: "Diskaun RM500 untuk kereta seterusnya", "zh-CN": "购车立减 RM500" },
      description: {
        en: "One Voucher worth RM500 on a car from Wheelersgate Automotives.",
        ms: "Satu Baucar bernilai RM500 untuk kereta daripada Wheelersgate Automotives.",
        "zh-CN": "一张价值 RM500 的优惠券，用于购买 Wheelersgate Automotives 的车辆。",
      },
      pointsCost: 10000,
      voucherValueSen: 50000,
      active: true,
    },
    {
      id: REWARD.car1000,
      companyId: COMPANY.automotives,
      name: {
        en: "RM1,000 off your next car",
        ms: "Diskaun RM1,000 untuk kereta seterusnya",
        "zh-CN": "购车立减 RM1,000",
      },
      description: {
        en: "One Voucher worth RM1,000 on a car from Wheelersgate Automotives.",
        ms: "Satu Baucar bernilai RM1,000 untuk kereta daripada Wheelersgate Automotives.",
        "zh-CN": "一张价值 RM1,000 的优惠券，用于购买 Wheelersgate Automotives 的车辆。",
      },
      pointsCost: 20000,
      voucherValueSen: 100000,
      active: true,
    },
  );
}
