import { myt } from "./club";

// made-up public data shaped like the /api/public endpoints; prices are a ringgit off the real list on purpose
const id = (n: number) => `0193b6c0-0000-7000-8000-${String(n).padStart(12, "0")}`;

const SIZES = ["S", "M", "L", "XL"] as const;

type Rm = [number, number, number, number];

const priced = (n: number, code: string, name: [string, string, string], rm: Rm, isAddOn = false) => ({
  id: id(n),
  code,
  name: { en: name[0], ms: name[1], "zh-CN": name[2] },
  bayType: code.includes("wash") || code === "hydro_sealant" ? "wash" : "general",
  pricing: "size_class",
  isAddOn,
  rates: SIZES.map((sizeClass, i) => ({ sizeClass, priceSen: rm[i]! * 100, durationMin: 60 })),
  fromSen: null,
});

const quoted = (n: number, code: string, name: [string, string, string], fromSen: number | null) => ({
  id: id(n),
  code,
  name: { en: name[0], ms: name[1], "zh-CN": name[2] },
  bayType: "film",
  pricing: "quotation",
  isAddOn: false,
  rates: [],
  fromSen,
});

export const CATALOGUE_SERVICES = [
  priced(7001, "premium_car_wash", ["Premium Car Wash", "Cucian Kereta Premium", "高级洗车"], [24, 31, 36, 41]),
  priced(7002, "hydro_sealant", ["Hydro Sealant", "Hydro Sealant", "疏水镀膜"], [36, 41, 46, 51], true),
  priced(7003, "basic_polish", ["Basic Polish", "Polish Asas", "基础抛光"], [231, 261, 311, 391]),
  priced(7004, "fine_polish", ["Fine Polish", "Polish Halus", "精细抛光"], [421, 521, 621, 781]),
  priced(7005, "ceramic_coating", ["Ceramic Coating", "Salutan Seramik", "陶瓷镀膜"], [431, 531, 631, 731], true),
  priced(
    7006,
    "headlight_restoration",
    ["Headlight Restoration & Coating", "Pemulihan & Salutan Lampu", "大灯翻新与镀膜"],
    [221, 241, 271, 321],
  ),
  priced(
    7007,
    "glass_watermark",
    ["Glass Watermark Removal + Coating", "Buang Kesan Air Kaca + Salutan", "玻璃水印去除与镀膜"],
    [311, 381, 481, 581],
  ),
  priced(
    7008,
    "leather_cleaning",
    ["Leather Cleaning & Treatment", "Cucian & Rawatan Kulit", "真皮清洁与护理"],
    [481, 581, 631, 661],
  ),
  priced(
    7009,
    "fabric_cleaning",
    ["Fabric Cleaning & Treatment", "Cucian & Rawatan Fabrik", "织物清洁与护理"],
    [551, 651, 751, 851],
  ),
  priced(
    7010,
    "dashboard_trim_carpet",
    ["Dashboard / Door Trim / Carpet Clean & Protect", "Papan Pemuka / Pintu / Karpet", "仪表台 / 门板 / 地毯"],
    [381, 441, 491, 551],
  ),
  priced(7011, "sanitising", ["Sanitising Treatment", "Rawatan Sanitasi", "杀菌消毒"], [51, 61, 71, 81]),
  quoted(7012, "partial_ppf", ["Partial PPF", "PPF Separa", "局部漆面保护膜"], 159900),
  quoted(7013, "full_ppf", ["Full Car PPF", "PPF Penuh", "全车漆面保护膜"], 299900),
  quoted(
    7014,
    "headlight_mirror_ppf",
    ["Headlights & Side Mirrors PPF", "PPF Lampu & Cermin Sisi", "大灯与后视镜保护膜"],
    39900,
  ),
  quoted(7015, "window_film", ["Window Film", "Filem Tingkap", "车窗隔热膜"], null),
];

export const catalogueBody = (services: unknown[] = CATALOGUE_SERVICES) => ({ services });

const week = (opensAt: string | null, closesAt: string | null, closedOn: number[] = []) =>
  Array.from({ length: 7 }, (_, weekday) =>
    closedOn.includes(weekday) ? { weekday, opensAt: null, closesAt: null } : { weekday, opensAt, closesAt },
  );

const named = (en: string, zh: string) => ({ en, ms: en, "zh-CN": zh });

export const PUBLIC_BRANCH = {
  kd: id(9001),
  chr: id(9002),
  okr: id(9003),
};

export const BRANCHES_BODY = {
  branches: [
    {
      id: PUBLIC_BRANCH.chr,
      code: "chr",
      name: named("Cheras", "蕉赖"),
      address: named("Inside Shell Taman Connaught, Cheras", "蕉赖康乐花园壳牌油站内"),
      phone: "+601100000202",
      mapUrl: "https://maps.example/cheras",
      appointmentRecommended: false,
      doesFilm: true,
      hours: week("10:00", "21:00"),
      closedDates: [],
    },
    {
      id: PUBLIC_BRANCH.kd,
      code: "kd",
      name: named("Kota Damansara", "哥打白沙罗"),
      address: named("Jalan PJU 3/43, Kota Damansara", "哥打白沙罗 PJU 3/43 路"),
      phone: "+601100000101",
      mapUrl: "https://maps.example/kd",
      appointmentRecommended: true,
      doesFilm: true,
      hours: week("09:30", "18:00", [0]),
      closedDates: [],
    },
    {
      id: PUBLIC_BRANCH.okr,
      code: "okr",
      name: named("Old Klang Road", "旧巴生路"),
      address: named("Inside Shell 3rd Mile, Jalan Klang Lama", "旧巴生路三英里壳牌油站内"),
      phone: "+601100000303",
      mapUrl: null,
      appointmentRecommended: false,
      doesFilm: false,
      hours: week("10:00", "21:00"),
      closedDates: [],
    },
  ],
};

export const LISTING = {
  c200: id(8001),
  civic: id(8002),
  macan: id(8003),
  hrv: id(8004),
  alphard: id(8005),
};

export const SHOWROOM = {
  name: "Wheelersgate Automotives",
  phone: "+601100009001",
  address: {
    en: "1, Jalan Contoh 7/1, Kota Damansara",
    ms: "1, Jalan Contoh 7/1, Kota Damansara",
    "zh-CN": "哥打白沙罗 Jalan Contoh 7/1 第1号",
  },
  mapUrl: null,
};

export const NO_SPECS = {
  variant: null,
  condition: "used",
  registeredYear: null,
  engineCc: null,
  powerHp: null,
  fuel: null,
  gears: null,
  drive: null,
  seats: null,
  doors: null,
  owners: null,
  serviceHistory: null,
  warrantyUntil: null,
  importCountry: null,
  auctionGrade: null,
  features: [],
  featuresOther: null,
};

export const FINANCE = { rateBp: 300, downPct: 10, years: 9 };

const car = (n: string, status: string, title: string, priceSen: number, over: Record<string, unknown> = {}) => {
  const [year, make, ...model] = title.split(" ");
  return {
    id: n,
    status,
    title,
    make,
    model: model.join(" "),
    year: Number(year),
    priceSen,
    mileageKm: 38000,
    body: "sedan",
    colour: "Obsidian Black",
    transmission: "automatic",
    description: { en: `${title}, one owner.`, ms: `${title}, seorang pemilik.` },
    specs: NO_SPECS,
    photos: [],
    finance: FINANCE,
    listedAt: myt("2026-10-01", "10:00"),
    wasPriceSen: null,
    priceCutAt: null,
    showroom: SHOWROOM,
    ...over,
  };
};

const photo = (listing: string, n: number) => ({ id: id(n), url: `/api/public/listings/${listing}/photos/${id(n)}` });

// a recond import with everything filled in
export const MACAN_SPECS = {
  ...NO_SPECS,
  variant: "T",
  condition: "recond",
  registeredYear: 2024,
  engineCc: 1984,
  powerHp: 265,
  fuel: "petrol",
  gears: 7,
  drive: "awd",
  seats: 5,
  doors: 5,
  owners: 0,
  serviceHistory: "full_dealer",
  warrantyUntil: "2027-12-31",
  importCountry: "JP",
  auctionGrade: "4.5",
  features: [
    "reverse_camera",
    "parking_sensors",
    "keyless_entry",
    "push_start",
    "cruise_control",
    "apple_carplay",
    "android_auto",
    "leather_seats",
    "sunroof",
    "power_tailgate",
  ],
  featuresOther: { en: "Sport Chrono package", ms: "Pakej Sport Chrono" },
};

export const LISTINGS_BODY = {
  listings: [
    car(LISTING.civic, "available", "2022 Honda Civic 1.5 RS", 11800000, { mileageKm: 41000, colour: "Ignite Red" }),
    // new on the story day's clock
    car(LISTING.hrv, "available", "2023 Honda HR-V 1.5 V", 12800000, {
      body: "suv",
      listedAt: myt("2026-12-10", "10:00"),
    }),
    car(LISTING.c200, "available", "2021 Mercedes-Benz C200 Avantgarde", 16880000, {
      photos: [photo(LISTING.c200, 8101)],
    }),
    car(LISTING.macan, "available", "2023 Porsche Macan T", 42000000, {
      body: "suv",
      mileageKm: 12000,
      specs: MACAN_SPECS,
      wasPriceSen: 44000000,
      priceCutAt: myt("2026-12-05", "10:00"),
      photos: [photo(LISTING.macan, 8102), photo(LISTING.macan, 8103), photo(LISTING.macan, 8104)],
    }),
    car(LISTING.alphard, "sold", "2021 Toyota Alphard 2.5 SC", 26800000, { body: "mpv" }),
  ],
};

// each element comes after the one before it on the page
export const inReadingOrder = (elements: Element[]) =>
  elements.every(
    (el, i) => i === 0 || (elements[i - 1]!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) > 0,
  );

// Saturday on the story day; Cheras opens at 10, Kota Damansara at 9:30 and not on Sundays
export const clockAt = (day: string, hhmm: string) => ({ now: myt(day, hhmm) });

export const POINTS_BODY = {
  detailingPointsPerRm: 1,
  carRmPerPoint: 100,
  carDiscountCapSen: 200000,
  pointsRule: { step: 20, min: 100, senPerPoint: 5 },
};

// the terms in force, as the backend keeps them: one field per language, English always there
export const termsBody = (body: Record<string, string | undefined> = {}) => ({
  version: 2,
  body: Object.fromEntries(
    Object.entries({
      en: "Your Deposit is refunded if you cancel or reschedule at least 24 hours before your slot.\n\nAn unpaid Deposit releases the slot after 15 minutes.",
      ms: "Deposit anda dipulangkan jika anda membatalkan atau menukar masa sekurang-kurangnya 24 jam sebelum slot anda.\n\nSlot dilepaskan jika deposit tidak dibayar dalam 15 minit.",
      "zh-CN": "如在预约时间至少 24 小时前取消或改期，订金将全额退还。\n\n订金未在 15 分钟内支付，预约时段将被释放。",
      ...body,
    }).filter(([, text]) => text !== undefined),
  ),
  publishedAt: myt("2026-12-01", "09:00"),
  cutoffHours: 24,
  depositRule: { refundBeforeCutoff: true, keepInsideCutoff: true, keepOnNoShow: true },
  deposit: { fixedSen: 10000, minBookingSen: 30000 },
  holdMinutes: 15,
});
