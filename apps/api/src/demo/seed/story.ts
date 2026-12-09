import { DAY, MINUTE } from "../../time.js";
import { BRANCHES, COMPANY, hoursOn, REWARD, serviceId } from "./catalogue.js";
import type { BranchCode, ServiceCode, Size } from "./catalogue.js";
import type { Builder, Customer, VisitPlan, Vehicle } from "./builder.js";
import { CUSTOMER_PERSONAS, personaCustomerId, personaLoginId, staffId } from "./people.js";
import type { CustomerPersona } from "./people.js";
import { addMonths, at, dayOf, plus, seedHash, seedId } from "./util.js";

export const STORY_DAY = "2026-12-12";
export const STORY_START = at(STORY_DAY, "08:00");

type VisitOpts = {
  branch: BranchCode;
  bay: string;
  services?: ServiceCode[];
  start: string;
  source?: VisitPlan["source"];
  depositOnline?: boolean;
  spend?: number;
  outcome?: VisitPlan["outcome"];
  bookedDaysBefore?: number;
  detailer?: string;
  quote?: VisitPlan["quote"];
  warranty?: VisitPlan["warranty"];
};

export function addStory(b: Builder) {
  const personas = Object.fromEntries(CUSTOMER_PERSONAS.map((p) => [p.key, p])) as Record<
    CustomerPersona["key"],
    CustomerPersona
  >;

  function personaCustomer(
    key: Exclude<CustomerPersona["key"], "tan">,
    over: Partial<Parameters<Builder["addCustomer"]>[0]>,
  ) {
    const p = personas[key];
    return b.addCustomer({
      key: `persona:${key}`,
      id: personaCustomerId(key),
      loginId: personaLoginId(key),
      name: p.name,
      phone: p.phone,
      language: p.language,
      tier: "silver",
      claimed: true,
      joinedAt: at("2025-11-01"),
      ...over,
    });
  }

  let n = 0;
  function visit(customer: Customer, vehicle: Vehicle, o: VisitOpts) {
    const [day, time] = o.start.split(" ") as [string, string];
    if (!hoursOn(o.branch, day)) throw new Error(`story visit on a closed day: ${o.start}`);
    const start = at(day, time);
    const services = o.services ?? [];
    const end = b.endFor(o.branch, start, services, vehicle.size, o.quote?.daysNeeded);
    const plan: VisitPlan = {
      key: `story:${customer.spec.key}:${++n}`,
      branch: o.branch,
      customer,
      vehicle,
      services,
      start,
      end,
      bay: o.bay,
      source: o.source ?? (customer.loginId ? "online" : "staff"),
      depositOnline: o.depositOnline ?? true,
      outcome: o.outcome ?? "collected",
      bookedAt: plus(start, -(o.bookedDaysBefore ?? 4) * DAY - 150 * MINUTE),
      spend: o.spend ?? 0,
      ...(o.detailer ? { detailer: o.detailer } : {}),
      ...(o.quote ? { quote: o.quote } : {}),
      ...(o.warranty ? { warranty: o.warranty } : {}),
    };
    b.addVisit(plan);
    return plan;
  }

  const car = (
    owner: Customer | null,
    key: string,
    make: string,
    model: string,
    size: Size,
    plate: string | null,
    colour: string,
    year: number,
  ) => b.addVehicle(owner, { key: `story:${key}`, make, model, size, plate, colour, year });

  const x5Sold = at("2025-11-15", "11:00");
  const ahmad = personaCustomer("ahmad", { tier: "gold", earlier: { tier: "silver", until: x5Sold } });
  const civic = car(ahmad, "ahmad-civic", "Honda", "Civic FE", "M", "WXY 8812", "Platinum White", 2023);
  const x5 = car(ahmad, "ahmad-x5", "BMW", "X5 xDrive45e M Sport", "L", "VFR 365", "Carbon Black", 2023);
  // old loyalty records; spends go in steps of 20, so 3,460 is out of reach without this Lot
  b.migrationLot(ahmad, "ahmad-2024", 290, at("2024-10-19", "12:00"));
  const showroom = addShowroom(b, { ahmad, x5, x5Sold });
  b.rows.tierChange.push({
    id: seedId("tier-change:ahmad-gold"),
    customerId: ahmad.id,
    fromTier: "silver",
    toTier: "gold",
    reason: "qualifying_up",
    at: x5Sold,
    seenAt: plus(x5Sold, DAY),
  });
  b.rows.warranty.push({
    id: seedId("warranty:ahmad-x5-ppf"),
    vehicleId: x5.id,
    product: "SunTek Full PPF",
    coverage: "Full car, included in the car deal",
    startsOn: "2025-11-15",
    endsOn: "2030-11-15",
  });

  const polish: ServiceCode[] = ["fine_polish", "ceramic_coating"];
  visit(ahmad, civic, { branch: "chr", bay: "G2", services: polish, start: "2025-12-20 10:00", spend: 3000 });
  visit(ahmad, x5, {
    branch: "kd",
    bay: "G1",
    services: ["leather_cleaning", "dashboard_trim_carpet"],
    start: "2025-12-27 09:30",
    source: "staff",
  });
  visit(ahmad, x5, { branch: "chr", bay: "G2", services: polish, start: "2026-01-10 10:00", spend: 940 });
  visit(ahmad, civic, {
    branch: "chr",
    bay: "G1",
    services: ["fabric_cleaning", "glass_watermark"],
    start: "2026-01-24 10:00",
    spend: 1000,
  });
  visit(ahmad, x5, {
    branch: "chr",
    bay: "G1",
    services: ["headlight_restoration", "glass_watermark", "sanitising"],
    start: "2026-01-31 10:00",
    spend: 1680,
  });
  const wash: ServiceCode[] = ["premium_car_wash"];
  visit(ahmad, x5, { branch: "chr", bay: "W1", services: wash, start: "2026-02-14 11:00", source: "walkin" });
  visit(ahmad, civic, {
    branch: "chr",
    bay: "G1",
    services: ["premium_car_wash", "sanitising"],
    start: "2026-03-28 11:00",
  });
  visit(ahmad, x5, {
    branch: "chr",
    bay: "W2",
    services: ["premium_car_wash", "hydro_sealant"],
    start: "2026-05-09 11:00",
    spend: 1000,
    source: "walkin",
  });
  visit(ahmad, x5, { branch: "kd", bay: "W1", services: wash, start: "2026-06-20 10:00", source: "walkin" });
  visit(ahmad, civic, {
    branch: "chr",
    bay: "G2",
    services: ["premium_car_wash", "sanitising"],
    start: "2026-07-18 12:00",
  });
  visit(ahmad, x5, { branch: "chr", bay: "W1", services: wash, start: "2026-08-22 11:00", source: "walkin" });
  visit(ahmad, civic, { branch: "chr", bay: "W2", services: wash, start: "2026-10-03 11:00", source: "walkin" });
  visit(ahmad, x5, { branch: "chr", bay: "W1", services: wash, start: "2026-10-24 11:00", source: "walkin" });
  visit(ahmad, x5, { branch: "chr", bay: "G2", services: polish, start: "2026-11-21 10:00", spend: 2000 });
  visit(ahmad, civic, {
    branch: "kd",
    bay: "G1",
    services: ["leather_cleaning", "dashboard_trim_carpet", "headlight_restoration"],
    start: "2026-11-28 09:30",
  });

  const invited = at("2026-03-01", "10:00");
  const lim = personaCustomer("lim", {
    tier: "black",
    earlier: { tier: "platinum", until: invited },
    blackInvitedUntil: addMonths(invited, 12),
    joinedAt: at("2025-11-01"),
  });
  const vellfire = car(lim, "lim-vellfire", "Toyota", "Vellfire 2.5", "XL", "VKL 7788", "Black", 2022);
  const macan = car(lim, "lim-macan", "Porsche", "Macan 2.0", "L", "WPM 911", "Chalk", 2021);
  const model3 = car(lim, "lim-model3", "Tesla", "Model 3 Long Range", "M", "VMT 3333", "Pearl White", 2024);
  b.rows.tierChange.push({
    id: seedId("tier-change:lim-black"),
    customerId: lim.id,
    fromTier: "platinum",
    toTier: "black",
    reason: "black_invite",
    at: invited,
    seenAt: plus(invited, DAY),
  });
  visit(lim, macan, { branch: "kd", bay: "G2", services: polish, start: "2025-12-19 09:30" });
  visit(lim, vellfire, {
    branch: "chr",
    bay: "G1",
    services: ["leather_cleaning", "dashboard_trim_carpet"],
    start: "2026-01-17 10:00",
  });
  visit(lim, vellfire, { branch: "kd", bay: "G2", services: polish, start: "2026-04-11 09:30" });
  visit(lim, macan, {
    branch: "chr",
    bay: "G1",
    services: ["leather_cleaning", "dashboard_trim_carpet"],
    start: "2026-06-13 10:00",
    spend: 1740,
  });
  visit(lim, model3, {
    branch: "kd",
    bay: "F1",
    start: "2026-08-15 09:30",
    quote: {
      lines: [{ service: "full_ppf", label: "SunTek Full Car PPF, gloss", priceSen: 780000 }],
      daysNeeded: 3,
      issuedBy: staffId("farid"),
      issuedAt: at("2026-08-03", "15:00"),
      coverage: "Full car",
    },
    warranty: { product: "SunTek Full PPF", coverage: "Full car" },
    detailer: "syafiq",
  });
  visit(lim, macan, {
    branch: "chr",
    bay: "G2",
    services: ["premium_car_wash", "hydro_sealant", "sanitising"],
    start: "2026-10-17 11:00",
  });
  visit(lim, vellfire, { branch: "okr", bay: "W1", services: wash, start: "2026-11-14 12:00", source: "walkin" });
  const limVoucher = seedId("voucher:lim-car500");
  const redeemed = at("2026-09-05", "14:00");
  b.reward(lim, limVoucher, 10000, COMPANY.automotives, redeemed);
  b.rows.voucher.push({
    id: limVoucher,
    customerId: lim.id,
    companyId: COMPANY.automotives,
    rewardId: REWARD.car500,
    kind: "reward",
    covers: { valueSen: 50000 },
    pointsSpent: 10000,
    tokenHash: seedHash("voucher:lim-car500"),
    expiresAt: addMonths(redeemed, 6),
    status: "active",
  });

  const rajesh = personaCustomer("rajesh", { joinedAt: at("2024-12-20") });
  const myvi = car(rajesh, "rajesh-myvi", "Perodua", "Myvi 1.5 AV", "S", "BNM 4417", "Granite Grey", 2020);
  b.migrationLot(rajesh, "rajesh-2024", 400, at("2024-12-20", "12:00"));
  b.migrationLot(rajesh, "rajesh-2025", 180, at("2025-03-08", "12:00"));
  visit(rajesh, myvi, {
    branch: "chr",
    bay: "G1",
    services: ["basic_polish", "ceramic_coating"],
    start: "2026-06-02 10:00",
  });

  const farah = personaCustomer("farah", { joinedAt: at("2026-11-20") });
  const mazda = car(farah, "farah-mazda3", "Mazda", "3 Sedan 2.0", "M", "VFA 6620", "Soul Red", 2022);
  const farahVisit = visit(farah, mazda, { branch: "chr", bay: "G1", services: polish, start: "2026-11-28 10:00" });

  const nurul = b.addCustomer({
    key: "persona:nurul",
    id: personaCustomerId("nurul"),
    name: personas.nurul.name,
    phone: personas.nurul.phone,
    language: personas.nurul.language,
    tier: "silver",
    claimed: false,
    joinedAt: at("2026-11-14"),
  });
  const city = car(nurul, "nurul-city", "Honda", "City 1.5 V", "M", "WNH 2051", "Ignite Red", 2021);
  const nurulVisit = visit(nurul, city, {
    branch: "okr",
    bay: "G1",
    services: ["basic_polish", "sanitising", "premium_car_wash"],
    start: "2026-11-14 11:00",
    source: "walkin",
  });
  b.rows.walkInEntry.push({
    id: seedId("walk-in:nurul"),
    branchId: BRANCHES.okr.id,
    customerId: nurul.id,
    vehicleId: city.id,
    serviceIds: nurulVisit.services.map(serviceId),
    position: 1,
    status: "assigned",
    estimatedStart: nurulVisit.start,
    jobId: seedId(`job:${nurulVisit.key}`),
  });

  const board = addCherasBoard(b, visit, car);

  return {
    ahmad,
    lim,
    rajesh,
    farah,
    nurul,
    farahVisit,
    board,
    showroom,
    afterSettle() {
      b.freeze(farah, `job:${farahVisit.key}`);
      const refundRaised = at("2026-12-03", "15:40");
      b.rows.refundRequest.push({
        id: seedId("refund:farah"),
        jobId: seedId(`job:${farahVisit.key}`),
        amountSen: 105000,
        isFull: true,
        reason: "Coating haze on the bonnet and roof a few days after collection.",
        raisedByLoginId: staffId("siewling"),
        status: "open",
        createdAt: refundRaised,
        updatedAt: refundRaised,
      });
      const reminder = b.rows.careReminder.find((r) => r.vehicleId === myvi.id)!;
      reminder.dueOn = "2026-09-02";
      reminder.lastSentAt = at("2026-09-02", "10:00");
    },
  };
}

type Visit = (customer: Customer, vehicle: Vehicle, o: VisitOpts) => VisitPlan;
type Car = (
  owner: Customer | null,
  key: string,
  make: string,
  model: string,
  size: Size,
  plate: string | null,
  colour: string,
  year: number,
) => Vehicle;

// Saturday's Cheras board as it stands at 08:00, before anything has happened
function addCherasBoard(b: Builder, visit: Visit, car: Car) {
  let phone = 4000;
  const person = (key: string, name: string, claimed = true) =>
    b.addCustomer({
      key: `board:${key}`,
      name,
      phone: `+60110000${++phone}`,
      language: "en",
      tier: "silver",
      claimed,
      joinedAt: at("2026-10-01"),
    });
  const booking = (
    who: Customer,
    v: Vehicle,
    bay: string,
    services: ServiceCode[],
    time: string,
    source: VisitPlan["source"] = "online",
  ) =>
    visit(who, v, {
      branch: "chr",
      bay,
      services,
      start: `2026-12-12 ${time}`,
      outcome: "booked",
      source: who.loginId ? source : "staff",
      bookedDaysBefore: 3,
    });

  const myviOwner = person("myvi", "Kelvin Ong");
  const cityOwner = person("city", "Siti Mariam");
  const x50Owner = person("x50", "Haziq Rahman", false);
  const alphardOwner = person("alphard", "Grace Lau");
  const axiaOwner = person("axia", "Muthu Selvam", false);
  const cx5Owner = person("cx5", "Jessica Yap");
  const viosOwner = person("vios", "Firdaus Kamal");
  const hrvOwner = person("hrv", "Ong Chee Keong", false);
  const bezzaOwner = person("bezza", "Nor Azlina", false);

  booking(
    myviOwner,
    car(myviOwner, "board-myvi", "Perodua", "Myvi 1.3 G", "S", "VDK 2231", "Electric Blue", 2019),
    "W1",
    ["premium_car_wash"],
    "10:00",
  );
  booking(
    cityOwner,
    car(cityOwner, "board-city", "Honda", "City 1.5 S", "M", "BQR 1123", "Lunar Silver", 2020),
    "W1",
    ["premium_car_wash", "hydro_sealant"],
    "10:30",
  );
  booking(
    x50Owner,
    car(x50Owner, "board-x50", "Proton", "X50 1.5T", "M", "VJK 4821", "Snow White", 2022),
    "W1",
    ["premium_car_wash"],
    "12:00",
  );
  booking(
    alphardOwner,
    car(alphardOwner, "board-alphard", "Toyota", "Alphard 2.5 SC", "XL", "WVA 88", "White Pearl", 2019),
    "W2",
    ["premium_car_wash"],
    "10:00",
  );
  booking(
    axiaOwner,
    car(axiaOwner, "board-axia", "Perodua", "Axia 1.0 AV", "S", "BPP 7350", "Ivory White", 2021),
    "G1",
    ["basic_polish"],
    "10:00",
  );
  const cx5 = booking(
    cx5Owner,
    car(cx5Owner, "board-cx5", "Mazda", "CX-5 2.0 GLS", "M", "VCX 5520", "Machine Grey", 2021),
    "G1",
    ["leather_cleaning"],
    "13:00",
  );
  const vios = booking(
    viosOwner,
    car(viosOwner, "board-vios", "Toyota", "Vios 1.5 G", "M", "WTV 1818", "Grey Metallic", 2020),
    "F1",
    ["leather_cleaning"],
    "10:00",
  );

  const hrv = car(hrvOwner, "board-hrv", "Honda", "HR-V 1.8 V", "M", "VHR 5061", "Passion Red", 2018);
  const bezza = car(bezzaOwner, "board-bezza", "Perodua", "Bezza 1.3 AV", "S", "BMB 3307", "Glittering Silver", 2020);
  const queue = [
    { who: hrvOwner, v: hrv, services: ["headlight_restoration"] as ServiceCode[], eta: "10:30" },
    { who: bezzaOwner, v: bezza, services: ["premium_car_wash", "hydro_sealant"] as ServiceCode[], eta: "11:00" },
  ];
  queue.forEach((q, i) =>
    b.rows.walkInEntry.push({
      id: seedId(`walk-in:board:${i}`),
      branchId: BRANCHES.chr.id,
      customerId: q.who.id,
      vehicleId: q.v.id,
      serviceIds: q.services.map(serviceId),
      position: i + 1,
      status: "waiting",
      estimatedStart: at("2026-12-12", q.eta),
    }),
  );
  return { cx5, vios };
}

type Listing = {
  key: string;
  make: string;
  model: string;
  year: number;
  rm: number;
  size: Size;
  body: string;
  colour: string;
  mileage: number;
  status: "available" | "reserved" | "sold";
};

// made-up stock, no VINs
const STOCK: Listing[] = [
  {
    key: "x5",
    make: "BMW",
    model: "X5 xDrive45e M Sport",
    year: 2023,
    rm: 365000,
    size: "L",
    body: "SUV",
    colour: "Carbon Black",
    mileage: 9000,
    status: "sold",
  },
  {
    key: "c200",
    make: "Mercedes-Benz",
    model: "C200 Avantgarde",
    year: 2021,
    rm: 168800,
    size: "M",
    body: "Sedan",
    colour: "Obsidian Black",
    mileage: 38000,
    status: "available",
  },
  {
    key: "civic",
    make: "Honda",
    model: "Civic 1.5 TC-P",
    year: 2022,
    rm: 118000,
    size: "M",
    body: "Sedan",
    colour: "Meteoroid Grey",
    mileage: 27000,
    status: "available",
  },
  {
    key: "camry",
    make: "Toyota",
    model: "Camry 2.5 V",
    year: 2021,
    rm: 138000,
    size: "L",
    body: "Sedan",
    colour: "Attitude Black",
    mileage: 41000,
    status: "available",
  },
  {
    key: "macan",
    make: "Porsche",
    model: "Macan 2.0",
    year: 2020,
    rm: 398000,
    size: "L",
    body: "SUV",
    colour: "Gentian Blue",
    mileage: 33000,
    status: "available",
  },
  {
    key: "hrv",
    make: "Honda",
    model: "HR-V 1.5 RS e:HEV",
    year: 2023,
    rm: 112000,
    size: "M",
    body: "SUV",
    colour: "Platinum White",
    mileage: 15000,
    status: "available",
  },
  {
    key: "vios",
    make: "Toyota",
    model: "Vios 1.5 G",
    year: 2022,
    rm: 68000,
    size: "M",
    body: "Sedan",
    colour: "Silver Metallic",
    mileage: 30000,
    status: "available",
  },
  {
    key: "330e",
    make: "BMW",
    model: "330e M Sport",
    year: 2021,
    rm: 189000,
    size: "M",
    body: "Sedan",
    colour: "Portimao Blue",
    mileage: 36000,
    status: "reserved",
  },
  {
    key: "glc",
    make: "Mercedes-Benz",
    model: "GLC 300 4MATIC",
    year: 2020,
    rm: 228000,
    size: "L",
    body: "SUV",
    colour: "Polar White",
    mileage: 52000,
    status: "reserved",
  },
  {
    key: "corolla",
    make: "Toyota",
    model: "Corolla Cross 1.8 V",
    year: 2022,
    rm: 115000,
    size: "M",
    body: "SUV",
    colour: "Celestite Grey",
    mileage: 24000,
    status: "sold",
  },
  {
    key: "accord",
    make: "Honda",
    model: "Accord 1.5 TC-P",
    year: 2021,
    rm: 135000,
    size: "L",
    body: "Sedan",
    colour: "Crystal Black",
    mileage: 39000,
    status: "sold",
  },
  {
    key: "cayenne",
    make: "Porsche",
    model: "Cayenne 3.0",
    year: 2019,
    rm: 420000,
    size: "XL",
    body: "SUV",
    colour: "Jet Black",
    mileage: 58000,
    status: "sold",
  },
];

export const SHOWROOM_BUYERS = [
  { key: "corolla", soldAt: "2026-03-14 15:00", sales: "aisyah" },
  { key: "accord", soldAt: "2026-07-11 12:00", sales: "marcus" },
  { key: "cayenne", soldAt: "2026-10-10 16:00", sales: "marcus" },
] as const;

function addShowroom(b: Builder, story: { ahmad: Customer; x5: Vehicle; x5Sold: Date }) {
  const listingId = (key: string) => seedId(`listing:${key}`);
  const stock = new Map<string, Vehicle>();
  for (const l of STOCK) {
    const vehicle =
      l.key === "x5"
        ? story.x5
        : b.addVehicle(null, {
            key: `stock:${l.key}`,
            make: l.make,
            model: l.model,
            size: l.size,
            plate: null,
            colour: l.colour,
            year: l.year,
          });
    stock.set(l.key, vehicle);
    b.rows.listing.push({
      id: listingId(l.key),
      vehicleId: vehicle.id,
      priceSen: l.rm * 100,
      description: {
        en: `${l.year} ${l.make} ${l.model}, ${l.colour}, ${l.mileage.toLocaleString("en-MY")} km. Full service history.`,
        ms: `${l.year} ${l.make} ${l.model}, ${l.colour}, ${l.mileage.toLocaleString("en-MY")} km. Rekod servis penuh.`,
        "zh-CN": `${l.year} ${l.make} ${l.model}，${l.colour}，${l.mileage.toLocaleString("en-MY")} 公里。完整保养记录。`,
      },
      body: l.body,
      transmission: "Automatic",
      mileageKm: l.mileage,
      status: l.status,
      published: true,
    });
  }

  const enquiries = [
    { key: "macan", name: "Daniel Chua", phone: "+601100005001", testDrive: true },
    { key: "camry", name: "Aishah Rahim", phone: "+601100005002", testDrive: false },
    { key: "hrv", name: "Vinod Nair", phone: "+601100005003", testDrive: true },
  ];
  enquiries.forEach((e, i) =>
    b.rows.enquiry.push({
      id: seedId(`enquiry:${i}`),
      listingId: listingId(e.key),
      name: e.name,
      phone: e.phone,
      wantsTestDrive: e.testDrive,
      status: "open",
    }),
  );

  // a car sale: Payments, the transfer out of Stock, Points and the welcome Voucher
  function sell(key: string, buyer: Customer, soldAt: Date, sales: string, voucherStatus: "active" | "expired") {
    const l = STOCK.find((s) => s.key === key)!;
    const vehicle = stock.get(key)!;
    const saleId = seedId(`car-sale:${key}`);
    const net = l.rm * 100;
    const welcome = seedId(`voucher:welcome:${key}`);
    b.rows.carSale.push({
      id: saleId,
      listingId: listingId(key),
      buyerCustomerId: buyer.id,
      priceSen: net,
      pointsDiscount: 0,
      netSen: net,
      pointsEarned: Math.floor(net / 10000),
      soldByLoginId: staffId(sales),
      soldAt,
      status: "completed",
    });
    const financed = Math.round(net * 0.8);
    const parts: [string, number, "bank_transfer" | "financing"][] = [
      ["down", net - financed, "bank_transfer"],
      ["loan", financed, "financing"],
    ];
    for (const [part, amount, method] of parts) {
      b.rows.payment.push({
        id: seedId(`payment:car:${key}:${part}`),
        carSaleId: saleId,
        companyId: COMPANY.automotives,
        kind: "car_sale",
        channel: "showroom",
        method,
        amountSen: amount,
        reference: `${method === "financing" ? "LN" : "TT"}-${key.toUpperCase()}-${part === "down" ? 1 : 2}`,
        status: "succeeded",
        recordedByLoginId: staffId(sales),
        paidAt: soldAt,
        sourceKey: `seed:car:${key}:${part}`,
      });
    }
    b.rows.ownershipTransfer.push({
      id: seedId(`transfer:${key}`),
      vehicleId: vehicle.id,
      toCustomerId: buyer.id,
      status: "confirmed",
      carSaleId: saleId,
      confirmedByLoginId: staffId(sales),
      confirmedAt: soldAt,
    });
    const row = b.rows.vehicle.find((v) => v.id === vehicle.id)!;
    row.ownerCustomerId = buyer.id;
    row.isStock = false;
    vehicle.ownerId = buyer.id;
    b.rows.voucher.push({
      id: welcome,
      customerId: buyer.id,
      companyId: COMPANY.detailing,
      kind: "welcome_ceramic",
      covers: { serviceId: serviceId("ceramic_coating") },
      issuedForCarSaleId: saleId,
      pointsSpent: 0,
      tokenHash: seedHash(`voucher:welcome:${key}`),
      expiresAt: addMonths(soldAt, 6),
      status: voucherStatus,
    });
    b.carSale(buyer, saleId, net, soldAt, staffId(sales));
    return vehicle;
  }

  sell("x5", story.ahmad, story.x5Sold, "marcus", "expired");
  return {
    stock,
    sell: (key: string, buyer: Customer, soldAt: Date, sales: string) =>
      sell(key, buyer, soldAt, sales, addMonths(soldAt, 6) <= STORY_START ? "expired" : "active"),
  };
}

export const storyDayOf = dayOf;
