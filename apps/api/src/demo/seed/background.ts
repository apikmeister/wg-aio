import { DAY, HOUR, MINUTE } from "../../time.js";
import { hoursOn, isOpen, priceSen } from "./catalogue.js";
import type { BranchCode, ServiceCode, Size } from "./catalogue.js";
import { TIER_RULES } from "./builder.js";
import type { Builder, Customer, Tier, Vehicle, VisitPlan } from "./builder.js";
import type { Language } from "./people.js";
import { SHOWROOM_BUYERS, STORY_DAY } from "./story.js";
import type { addStory } from "./story.js";
import { staffId, staffIn } from "./people.js";
import { addDays, at, dayOf, daysBetween, plus, rng, seedId } from "./util.js";

// what the history adds up to, from 13 Dec 2025 to 11 Dec 2026
export const TARGETS = {
  firstDay: "2025-12-13",
  lastDay: "2026-12-11",
  customers: 400,
  vehicles: 600,
  jobs: 4000,
  branchShare: { chr: 0.45, kd: 0.35, okr: 0.2 } as Record<BranchCode, number>,
  mix: { wash: 0.65, polish: 0.2, interior: 0.12, film: 0.03 },
  revenueSen: 110_000_000,
  methodShare: { duitnow_qr: 0.55, credit_card: 0.28, debit_card: 0.17 },
  depositsOnline: 0.3,
  noShowRate: 0.06,
  tiers: { silver: 312, gold: 64, platinum: 20, black: 4 } as Record<Tier, number>,
  claimed: 0.7,
  expiredShare: 0.03,
} as const;

export type Category = keyof typeof TARGETS.mix;

const MALAY_FIRST = [
  "Aiman",
  "Hafizah",
  "Syahmi",
  "Nurul Ain",
  "Faizal",
  "Amirah",
  "Khairul",
  "Sofea",
  "Irfan",
  "Zulaikha",
  "Hakim",
  "Liyana",
  "Azlan",
  "Balqis",
  "Rashid",
  "Farhana",
  "Zikri",
  "Aqilah",
  "Shahrul",
  "Mardhiah",
];
const MALAY_LAST = [
  "Ismail",
  "Abdullah",
  "Hassan",
  "Rahman",
  "Yusof",
  "Othman",
  "Salleh",
  "Ibrahim",
  "Kassim",
  "Mansor",
  "Zakaria",
  "Hamid",
];
const CHINESE = ["Tan", "Lim", "Lee", "Wong", "Ng", "Chong", "Goh", "Chan", "Teoh", "Low", "Yeoh", "Khoo"];
const CHINESE_GIVEN = [
  "Wei Ming",
  "Siew Mei",
  "Jun Hao",
  "Hui Min",
  "Kah Wai",
  "Li Ying",
  "Chee Seng",
  "Mei Xin",
  "Zhi Hao",
  "Pei Shan",
  "Boon Keat",
  "Xin Yi",
];
const INDIAN_FIRST = [
  "Suresh",
  "Priya",
  "Arjun",
  "Kavya",
  "Ganesh",
  "Deepa",
  "Vikram",
  "Shanti",
  "Ravi",
  "Anitha",
  "Prakash",
  "Meena",
];
const INDIAN_LAST = ["Pillai", "Nair", "Subramaniam", "Krishnan", "Rajan", "Menon", "Muniandy", "Raju"];

const MODELS: [string, string, Size, number][] = [
  ["Perodua", "Myvi 1.5", "S", 14],
  ["Perodua", "Axia 1.0", "S", 6],
  ["Perodua", "Bezza 1.3", "S", 5],
  ["Proton", "Saga 1.3", "S", 4],
  ["Proton", "Iriz 1.6", "S", 2],
  ["Honda", "City 1.5", "M", 8],
  ["Honda", "Civic 1.5", "M", 6],
  ["Toyota", "Vios 1.5", "M", 6],
  ["Proton", "X50 1.5T", "M", 6],
  ["Honda", "HR-V 1.5", "M", 5],
  ["Mazda", "CX-5 2.0", "M", 3],
  ["Perodua", "Ativa 1.0T", "M", 4],
  ["Toyota", "Corolla Cross 1.8", "M", 3],
  ["Proton", "X70 1.5T", "L", 5],
  ["Honda", "CR-V 1.5T", "L", 4],
  ["Toyota", "Camry 2.5", "L", 2],
  ["BMW", "X3 xDrive30e", "L", 2],
  ["Mercedes-Benz", "GLC 300", "L", 2],
  ["Perodua", "Aruz 1.5", "L", 2],
  ["Toyota", "Alphard 2.5", "XL", 3],
  ["Toyota", "Vellfire 2.5", "XL", 2],
  ["Toyota", "Fortuner 2.8", "XL", 2],
  ["Hyundai", "Staria 2.2", "XL", 2],
];
const COLOURS = ["White", "Silver", "Grey", "Black", "Red", "Blue", "Bronze", "Pearl White"];
const PLATE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXY";

const SERVICE_SETS: Record<Category, [ServiceCode[], number][]> = {
  wash: [
    [["premium_car_wash"], 60],
    [["premium_car_wash", "hydro_sealant"], 40],
  ],
  polish: [
    [["basic_polish"], 26],
    [["basic_polish", "ceramic_coating"], 20],
    [["fine_polish"], 14],
    [["fine_polish", "ceramic_coating"], 24],
    [["headlight_restoration"], 9],
    [["glass_watermark"], 7],
  ],
  interior: [
    [["leather_cleaning"], 30],
    [["fabric_cleaning"], 25],
    [["dashboard_trim_carpet"], 25],
    [["sanitising"], 8],
    [["leather_cleaning", "sanitising"], 12],
  ],
  film: [],
};

const FILM: { service: ServiceCode; label: string; from: number; to: number; days: number; weight: number }[] = [
  { service: "full_ppf", label: "SunTek Full Car PPF", from: 2999, to: 7800, days: 3, weight: 30 },
  { service: "partial_ppf", label: "SunTek Partial PPF, front end", from: 1599, to: 3200, days: 2, weight: 35 },
  {
    service: "headlight_mirror_ppf",
    label: "SunTek Headlights & Side Mirrors PPF",
    from: 399,
    to: 900,
    days: 1,
    weight: 20,
  },
  { service: "window_film", label: "SunTek window film, full set", from: 900, to: 2200, days: 1, weight: 15 },
];

export const categoryOf = (codes: ServiceCode[]): Category => {
  if (codes.some((c) => ["partial_ppf", "full_ppf", "headlight_mirror_ppf", "window_film"].includes(c))) return "film";
  if (
    codes.some((c) =>
      ["basic_polish", "fine_polish", "ceramic_coating", "headlight_restoration", "glass_watermark"].includes(c),
    )
  )
    return "polish";
  if (codes.some((c) => ["leather_cleaning", "fabric_cleaning", "dashboard_trim_carpet", "sanitising"].includes(c)))
    return "interior";
  return "wash";
};

type Slot = { day: string; branch: BranchCode; category: Category };
type Plan = Slot & {
  customer: Customer;
  vehicle: Vehicle;
  services: ServiceCode[];
  points: number;
  quote?: VisitPlan["quote"];
};

export function addBackground(b: Builder, story: ReturnType<typeof addStory>) {
  const r = rng("background");
  const storyCustomers = b.customers.length;

  const tiersLeft = { ...TARGETS.tiers };
  for (const c of b.customers) tiersLeft[c.spec.tier]--;
  const count = TARGETS.customers - storyCustomers;
  const storyClaimed = b.customers.filter((c) => c.loginId).length;
  const claimedLeft = Math.round(TARGETS.customers * TARGETS.claimed) - storyClaimed;
  const tierList = r.shuffle(
    (Object.entries(tiersLeft) as [Tier, number][]).flatMap(([t, n]) => Array<Tier>(n).fill(t)),
  );
  const claimedFlags = r.shuffle(Array.from({ length: count }, (_, i) => i < claimedLeft));
  const firstDay = TARGETS.firstDay;

  const home = new Map<Customer, BranchCode>();
  const plan = new Map<Customer, number>();
  const bg: Customer[] = [];
  for (let i = 0; i < count; i++) {
    const kind = r.weighted([
      ["malay", 50],
      ["chinese", 32],
      ["indian", 18],
    ] as const);
    const name =
      kind === "malay"
        ? `${r.pick(MALAY_FIRST)} ${r.pick(MALAY_LAST)}`
        : kind === "chinese"
          ? `${r.pick(CHINESE)} ${r.pick(CHINESE_GIVEN)}`
          : `${r.pick(INDIAN_FIRST)} ${r.pick(INDIAN_LAST)}`;
    const language: Language =
      kind === "malay"
        ? r.weighted([
            ["ms", 55],
            ["en", 45],
          ])
        : kind === "chinese"
          ? r.weighted([
              ["zh-CN", 50],
              ["en", 50],
            ])
          : "en";
    const tier = tierList[i]!;
    const c = b.addCustomer({
      key: `bg:${i}`,
      name,
      phone: `+60110000${3001 + i}`,
      language,
      tier,
      claimed: claimedFlags[i]!,
      joinedAt: at(addDays(firstDay, r.int(-40, 300))),
      ...(tier === "black" ? { blackInvitedUntil: at(addDays(firstDay, r.int(120, 330)), "10:00") } : {}),
    });
    home.set(
      c,
      r.weighted([
        ["chr", 45],
        ["kd", 35],
        ["okr", 20],
      ] as const),
    );
    plan.set(c, 0);
    bg.push(c);
  }
  for (const c of bg.filter((c) => c.spec.tier === "black")) {
    const invited = at(addDays(dayOf(c.spec.blackInvitedUntil!), -365), "10:00");
    b.rows.tierChange.push({
      id: seedId(`tier-change:${c.spec.key}`),
      customerId: c.id,
      fromTier: "platinum",
      toTier: "black",
      reason: "black_invite",
      at: invited,
      seenAt: plus(invited, DAY),
    });
  }

  // lapsed: migrated from the old records, never came back, and their Points ran out
  const lapsed = new Set(r.shuffle(bg.filter((c) => c.spec.tier === "silver")).slice(0, 40));

  const vehiclesOf = new Map<Customer, Vehicle[]>();
  const ownedSoFar = b.rows.vehicle.filter((v) => !v.isStock).length;
  const sold = SHOWROOM_BUYERS.length;
  let extra = TARGETS.vehicles - ownedSoFar - bg.length - sold;
  const plate = () => {
    const l = () => r.pick([...PLATE_LETTERS]);
    return `${r.pick(["V", "W", "B"])}${l()}${l()} ${r.int(1, 9999)}`;
  };
  const newCar = (c: Customer) => {
    const [make, model, size] = r.weighted(MODELS.map((m) => [m, m[3]] as const));
    const v = b.addVehicle(c, {
      key: `bg:${c.spec.key}:${vehiclesOf.get(c)?.length ?? 0}`,
      make,
      model,
      size,
      plate: plate(),
      colour: r.pick(COLOURS),
      year: r.int(2014, 2025),
    });
    vehiclesOf.set(c, [...(vehiclesOf.get(c) ?? []), v]);
  };
  for (const c of bg) newCar(c);
  const active = bg.filter((c) => !lapsed.has(c));
  while (extra-- > 0) newCar(r.pick(active));

  // Job slots: branch per month, category mix
  const days = daysBetween(firstDay, TARGETS.lastDay);
  const storyCount = countStoryJobs(b);
  const total = TARGETS.jobs - storyCount.total;
  const months = 12;
  const perMonth = Array.from(
    { length: months },
    (_, m) => Math.round((total * (m + 1)) / months) - Math.round((total * m) / months),
  );
  const slots: Slot[] = [];
  perMonth.forEach((n, m) => {
    // Old Klang Road opened last and keeps growing; the others split the rest 45:35
    const okr = 0.14 + (0.12 * m) / (months - 1);
    const share = { okr, chr: ((1 - okr) * 45) / 80, kd: ((1 - okr) * 35) / 80 };
    const monthDays = days.slice(Math.floor((m * days.length) / months), Math.floor(((m + 1) * days.length) / months));
    let given = 0;
    (["chr", "kd", "okr"] as const).forEach((branch, i) => {
      const k = i === 2 ? n - given : Math.round(n * share[branch]);
      given += k;
      const open = monthDays.filter((d) => isOpen(branch, d));
      for (let j = 0; j < k; j++)
        slots.push({ day: open[Math.floor((j * open.length) / k)]!, branch, category: "wash" });
    });
  });
  const cats = (Object.entries(TARGETS.mix) as [Category, number][]).flatMap(([cat, share]) =>
    Array<Category>(Math.max(0, Math.round(TARGETS.jobs * share) - storyCount[cat])).fill(cat),
  );
  while (cats.length < slots.length) cats.push("wash");
  r.shuffle(cats)
    .slice(0, slots.length)
    .forEach((cat, i) => (slots[i]!.category = cat));
  // no film at Old Klang Road: trade places with a slot elsewhere
  for (const s of slots.filter((s) => s.category === "film" && s.branch === "okr")) {
    const other = slots.find((o) => o.branch !== "okr" && o.category !== "film" && o.day >= s.day)!;
    [s.category, other.category] = [other.category, s.category];
  }

  // who comes in for what: big work first, to the Customers who need it for their Tier
  const order: Category[] = ["film", "polish", "interior", "wash"];
  slots.sort((a, b2) => order.indexOf(a.category) - order.indexOf(b2.category) || (a.day < b2.day ? -1 : 1));
  const plans: Plan[] = [];
  const need = (c: Customer) => TIER_RULES[c.spec.tier].min - plan.get(c)!;
  const room = (c: Customer) => TIER_RULES[c.spec.tier].max - 1 - plan.get(c)!;
  for (const slot of slots) {
    const draft = (c: Customer) => {
      const vehicle = r.pick(vehiclesOf.get(c)!);
      if (slot.category === "film") {
        const f = r.weighted(FILM.map((x) => [x, x.weight] as const));
        const rm = Math.round((f.from + r.next() * (f.to - f.from)) / 10) * 10;
        return { vehicle, services: [] as ServiceCode[], filmRm: rm, film: f };
      }
      return { vehicle, services: r.weighted(SERVICE_SETS[slot.category]) };
    };
    const points = (c: Customer, d: ReturnType<typeof draft>) => {
      const bill =
        "filmRm" in d
          ? d.filmRm! * 100
          : d.services.reduce((s, code) => s + priceSen(code, d.vehicle.size), 0) *
            ((100 - TIER_RULES[c.spec.tier].pct) / 100);
      return Math.floor((bill * TIER_RULES[c.spec.tier].mult) / 100);
    };
    const needy = active.filter((c) => need(c) > 0);
    let chosen: { c: Customer; d: ReturnType<typeof draft> } | undefined;
    for (let attempt = 0; attempt < 40 && !chosen; attempt++) {
      const pool = needy.length && slot.category !== "wash" && r.chance(0.8) ? needy : active;
      const c = r.weighted(
        pool.map((x) => [x, (home.get(x) === slot.branch ? 4 : 1) * (need(x) > 0 ? 1 + need(x) / 3000 : 1)] as const),
      );
      const d = draft(c);
      if (points(c, d) <= room(c)) chosen = { c, d };
    }
    if (!chosen) continue;
    const { c, d } = chosen;
    plan.set(c, plan.get(c)! + points(c, d));
    const p: Plan = { ...slot, customer: c, vehicle: d.vehicle, services: d.services, points: points(c, d) };
    if ("film" in d && d.film) {
      p.services = [];
      p.quote = {
        lines: [{ service: d.film.service, label: d.film.label, priceSen: d.filmRm! * 100 }],
        daysNeeded: d.film.days,
        issuedBy: "",
        issuedAt: at(addDays(slot.day, -10), "15:00"),
        coverage: d.film.label,
      };
    }
    plans.push(p);
  }

  // put them on the board, film first so the long ones get their Bay
  plans.sort((a, b2) =>
    a.day < b2.day ? -1 : a.day > b2.day ? 1 : order.indexOf(a.category) - order.indexOf(b2.category),
  );
  const deposits = { online: 0, all: 0 };
  const lastClose = at(TARGETS.lastDay, "23:59");
  let n = 0;
  for (const p of plans) {
    let placed: ReturnType<Builder["findSlot"]>;
    // the planned day, then the days after it, then the days before
    const tryDays = [
      ...Array.from({ length: 21 }, (_, i) => addDays(p.day, i)),
      ...Array.from({ length: 20 }, (_, i) => addDays(p.day, -1 - i)),
    ];
    for (const day of tryDays) {
      if (placed) break;
      if (day > TARGETS.lastDay || day < TARGETS.firstDay) continue;
      const h = hoursOn(p.branch, day);
      if (!h) continue;
      const span = (h.close.getTime() - h.open.getTime()) / MINUTE;
      const prefer = r.int(0, Math.max(0, span - 120));
      placed = b.findSlot(p.branch, day, p.services, p.vehicle.size, prefer, p.quote?.daysNeeded);
      placed ??= b.findSlot(p.branch, day, p.services, p.vehicle.size, 0, p.quote?.daysNeeded);
      // everything in the history is done before the story day opens
      if (placed && placed.end > lastClose) placed = undefined;
    }
    if (!placed) {
      plan.set(p.customer, plan.get(p.customer)! - p.points);
      continue;
    }
    const key = `bg:${++n}`;
    const walkin = !p.quote && r.chance(0.32);
    const tier = b.tierAt(p.customer, placed.start);
    const bill = p.quote
      ? p.quote.lines[0]!.priceSen
      : p.services.reduce((s, code) => s + priceSen(code, p.vehicle.size), 0) * ((100 - TIER_RULES[tier].pct) / 100);
    const hasDeposit = !walkin && (!!p.quote || bill >= 30000);
    let online = !walkin && !!p.customer.loginId && r.chance(0.5);
    if (hasDeposit) {
      online = !!p.customer.loginId && deposits.online + 1 <= TARGETS.depositsOnline * (deposits.all + 1);
      deposits.all++;
      if (online) deposits.online++;
    }
    const visit: VisitPlan = {
      key,
      branch: p.branch,
      customer: p.customer,
      vehicle: p.vehicle,
      services: p.services,
      start: placed.start,
      end: placed.end,
      bay: placed.bay,
      source: walkin ? "walkin" : online ? "online" : "staff",
      depositOnline: online,
      outcome: "collected",
      bookedAt: plus(placed.start, -(r.int(1, 12) * DAY + r.int(1, 20) * 30 * MINUTE)),
      spend: lapsed.has(p.customer) || !r.chance(0.3) ? 0 : "auto",
      ...(p.quote
        ? {
            quote: { ...p.quote, issuedBy: managerOf(p.branch) },
            warranty: { product: p.quote.lines[0]!.label, coverage: p.quote.coverage },
          }
        : {}),
    };
    b.addVisit(visit);
  }

  // how far each Customer may spend before their Qualifying Points leave their Tier's band
  for (const c of bg) {
    const q = plan.get(c)!;
    c.spec.spendBudget =
      c.spec.tier === "black" ? q : c.spec.tier === "silver" ? 3000 : Math.max(0, q - TIER_RULES[c.spec.tier].min - 20);
  }

  // no-shows: about 6% of all Bookings
  const booked = b.visits().filter((v) => v.source !== "walkin").length;
  const noShows = Math.round((booked * TARGETS.noShowRate) / (1 - TARGETS.noShowRate));
  const nsRng = rng("no-shows");
  for (let i = 0; i < noShows; i++) {
    const c = nsRng.pick(active);
    const vehicle = nsRng.pick(vehiclesOf.get(c)!);
    const branch = nsRng.weighted([
      ["chr", 45],
      ["kd", 35],
      ["okr", 20],
    ] as const);
    let day = days[nsRng.int(0, days.length - 1)]!;
    while (!isOpen(branch, day)) day = addDays(day, 1);
    if (day > TARGETS.lastDay) day = addDays(day, -7);
    const services = nsRng.weighted(SERVICE_SETS[nsRng.chance(0.7) ? "wash" : "interior"]);
    const h = hoursOn(branch, day)!;
    const start = plus(h.open, nsRng.int(0, 10) * 30 * MINUTE);
    const end = b.endFor(branch, start, services, vehicle.size);
    const bill = services.reduce((s, code) => s + priceSen(code, vehicle.size), 0);
    const online =
      !!c.loginId &&
      (bill < 30000 ? nsRng.chance(0.5) : deposits.online + 1 <= TARGETS.depositsOnline * (deposits.all + 1));
    if (bill >= 30000) {
      deposits.all++;
      if (online) deposits.online++;
    }
    b.addVisit({
      key: `bg:no-show:${i}`,
      branch,
      customer: c,
      vehicle,
      services,
      start,
      end,
      bay: categoryOf(services) === "wash" ? "W1" : "G1",
      source: online ? "online" : "staff",
      depositOnline: online,
      outcome: "no_show",
      bookedAt: plus(start, -nsRng.int(1, 8) * DAY),
      spend: 0,
    });
  }

  // today at Kota Damansara and Old Klang Road: a normal day's Bookings
  const today = rng("today");
  for (const [branch, k] of [
    ["kd", 6],
    ["okr", 5],
  ] as const) {
    for (let i = 0; i < k; i++) {
      const c = today.pick(active.filter((x) => home.get(x) === branch));
      const vehicle = today.pick(vehiclesOf.get(c)!);
      const services = today.weighted(
        SERVICE_SETS[
          today.weighted([
            ["wash", 60],
            ["polish", 25],
            ["interior", 15],
          ] as const)
        ],
      );
      const slot = b.findSlot(branch, STORY_DAY, services, vehicle.size, today.int(0, 8) * 30);
      if (!slot) continue;
      b.addVisit({
        key: `today:${branch}:${i}`,
        branch,
        customer: c,
        vehicle,
        services,
        start: slot.start,
        end: slot.end,
        bay: slot.bay,
        source: c.loginId ? "online" : "staff",
        depositOnline: true,
        outcome: "booked",
        bookedAt: plus(slot.start, -today.int(1, 6) * DAY - today.int(2, 9) * HOUR),
        spend: 0,
      });
    }
  }

  // three of the four car sales went to background Customers
  const buyerPool = r.shuffle(active.filter((c) => c.spec.tier !== "silver" && c.spec.tier !== "black"));
  for (const s of SHOWROOM_BUYERS) {
    const [day, time] = s.soldAt.split(" ") as [string, string];
    const price = STOCK_PRICES[s.key]!;
    const buyer = buyerPool.find((c) => plan.get(c)! + Math.floor(price / 100) <= TIER_RULES[c.spec.tier].max - 1)!;
    buyerPool.splice(buyerPool.indexOf(buyer), 1);
    plan.set(buyer, plan.get(buyer)! + Math.floor(price / 100));
    story.showroom.sell(s.key, buyer, at(day, time), s.sales);
  }

  return {
    lapsed: [...lapsed],
    // the expired Points come from old Lots sized after the rest is settled
    addLapsedLots(target: number) {
      const lr = rng("lapsed");
      const people = [...lapsed];
      const weights = people.map(() => 0.5 + lr.next());
      const sum = weights.reduce((a, w) => a + w, 0);
      let given = 0;
      people.forEach((c, i) => {
        const amount = i === people.length - 1 ? target - given : Math.round((target * weights[i]!) / sum);
        given += amount;
        const earned = at(addDays("2023-12-20", lr.int(0, 340)), "12:00");
        b.migrationLot(c, `lapsed:${i}`, amount, earned);
      });
    },
  };
}

const STOCK_PRICES: Record<string, number> = { corolla: 115000, accord: 135000, cayenne: 420000 };
const managerOf = (branch: BranchCode) => staffId(staffIn(branch, "branch_manager")[0]!.key);

function countStoryJobs(b: Builder) {
  const counts: Record<Category, number> & { total: number } = { wash: 0, polish: 0, interior: 0, film: 0, total: 0 };
  for (const v of b.visits()) {
    if (v.outcome !== "collected") continue;
    const day = dayOf(v.start);
    if (day < TARGETS.firstDay || day > TARGETS.lastDay) continue;
    counts[categoryOf(v.quote ? v.quote.lines.map((l) => l.service) : v.services)]++;
    counts.total++;
  }
  return counts;
}
