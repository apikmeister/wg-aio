import { myt } from "./club";

// made-up Showroom data shaped like the admin showroom endpoints, with fake phones
const id = (n: number) => `0193b6c0-0000-7000-8000-${String(n).padStart(12, "0")}`;

export const C200 = id(5001);
export const CIVIC_LISTING = id(5002);
export const ACCORD = id(5003);
export const BUYER = id(5101);
export const VOUCHER = id(5201);
export const SALE = id(5301);
export const ENQUIRY = id(5401);
export const LISTING_PHOTO = id(5501);
export const NEW_LISTING = id(5004);
export { myt };

// a used car with nothing else given, unless a test says otherwise
export const carSpecs = (over: Record<string, unknown> = {}) => ({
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
  ...over,
});

export function listingBody(over: Record<string, unknown> = {}) {
  return {
    id: C200,
    status: "available",
    published: true,
    priceSen: 16880000,
    wasPriceSen: null,
    priceCutOn: null,
    daysListed: 24,
    description: { en: "One owner, full service history." },
    body: "sedan",
    transmission: "automatic",
    mileageKm: 38000,
    specs: carSpecs(),
    vehicle: {
      id: id(5601),
      make: "Mercedes-Benz",
      model: "C200 Avantgarde",
      year: 2021,
      colour: "Obsidian Black",
      sizeClass: "M",
    },
    photos: [],
    ...over,
  };
}

export const civicListing = (over: Record<string, unknown> = {}) =>
  listingBody({
    id: CIVIC_LISTING,
    priceSen: 11800000,
    description: { en: "Low mileage." },
    mileageKm: 27000,
    vehicle: {
      id: id(5602),
      make: "Honda",
      model: "Civic 1.5 TC-P",
      year: 2022,
      colour: "Meteoroid Grey",
      sizeClass: "M",
    },
    ...over,
  });

export const accordListing = (over: Record<string, unknown> = {}) =>
  listingBody({
    id: ACCORD,
    status: "sold",
    priceSen: 13500000,
    vehicle: {
      id: id(5603),
      make: "Honda",
      model: "Accord 1.5 TC-P",
      year: 2021,
      colour: "Crystal Black",
      sizeClass: "L",
    },
    ...over,
  });

export function buyerBody(over: Record<string, unknown> = {}) {
  return {
    id: BUYER,
    name: "Chong Wai Mun (demo)",
    phone: "+601100001077",
    spendablePoints: 0,
    pointsDebt: false,
    vouchers: [],
    carsBought: [],
    ...over,
  };
}

// a net and an earn no browser sum would land on, so the screen must show the server's
export function previewBody(over: Record<string, unknown> = {}) {
  return {
    listingId: C200,
    buyerCustomerId: BUYER,
    priceSen: 16880000,
    points: 0,
    pointsValueSen: 0,
    voucher: null,
    netSen: 16880000,
    pointsToEarn: 1688,
    spendablePoints: 0,
    maxPoints: 0,
    pointsRule: { step: 20, min: 100, senPerPoint: 5 },
    ...over,
  };
}

export function recordedBody(over: Record<string, unknown> = {}) {
  return {
    id: SALE,
    listingId: C200,
    buyerCustomerId: BUYER,
    priceSen: 16880000,
    points: 0,
    pointsValueSen: 0,
    voucher: null,
    netSen: 16880000,
    pointsEarned: 1688,
    pointsAvailableAt: myt("2026-12-26", "10:00"),
    soldAt: myt("2026-12-12", "10:00"),
    payments: [{ id: id(5701), method: "bank_transfer", amountSen: 16880000, reference: "TT-0001" }],
    welcomeVoucher: { id: id(5801), expiresAt: myt("2027-06-12", "10:00") },
    ...over,
  };
}

export function enquiryBody(over: Record<string, unknown> = {}) {
  return {
    id: ENQUIRY,
    listing: { id: C200, title: "2021 Mercedes-Benz C200 Avantgarde", status: "available" },
    name: "Lee Kah Wai (demo)",
    phone: "+601100001088",
    wantsTestDrive: true,
    customerId: null,
    status: "open",
    receivedAt: myt("2026-12-11", "16:45"),
    ...over,
  };
}

export function mySaleBody(over: Record<string, unknown> = {}) {
  return {
    id: SALE,
    soldAt: myt("2026-10-10", "16:00"),
    car: { listingId: ACCORD, title: "2021 Honda Accord 1.5 TC-P" },
    buyer: { id: BUYER, name: "Chong Wai Mun (demo)", phone: "+601100001077" },
    netSen: 13377777,
    pointsGiven: 1337,
    status: "completed",
    soldBy: { id: id(5901), name: "Marcus" },
    refund: null,
    ...over,
  };
}
