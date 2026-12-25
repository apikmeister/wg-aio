import type { LANGUAGES, STAFF_ROLES } from "@wg/contract";
import type { BranchCode } from "./catalogue.js";
import { seedId } from "./util.js";

// every name here is made up; nobody is the real owner

type StaffRole = (typeof STAFF_ROLES)[number];

export type StaffPersona = {
  key: string;
  name: string;
  role: StaffRole;
  branch: BranchCode | null;
  phone: string;
  email: string;
  story: string;
};

const staff = (
  key: string,
  name: string,
  role: StaffRole,
  branch: BranchCode | null,
  phone: string,
  story: string,
): StaffPersona => ({ key, name, role, branch, phone: `+6011000${phone}`, email: `${key}@example.test`, story });

export const STAFF: StaffPersona[] = [
  staff(
    "owner",
    "Owner (demo)",
    "owner",
    null,
    "02001",
    "Runs all three Branches and the showroom. Starts the day on the dashboard.",
  ),
  staff(
    "siewling",
    "Siew Ling",
    "branch_manager",
    "chr",
    "02101",
    "Cheras Branch Manager. Two requests of hers wait for the Owner.",
  ),
  staff("nadia", "Nadia", "front_desk", "chr", "02102", "Cheras Front Desk. Checks cars in by QR."),
  staff("amir", "Amir", "detailer", "chr", "02111", "Cheras Detailer, on the demo phone. Gets Ahmad's Civic."),
  staff("hafiz", "Hafiz", "detailer", "chr", "02112", "Cheras Detailer. Has the Alphard in W2."),
  staff("weijie", "Wei Jie", "detailer", "chr", "02113", "Cheras Detailer. Has the Axia in G1."),
  staff("kumar", "Kumar", "detailer", "chr", "02114", "Cheras Detailer."),
  staff("farid", "Farid", "branch_manager", "kd", "02201", "Kota Damansara Branch Manager."),
  staff("joanne", "Joanne", "front_desk", "kd", "02202", "Kota Damansara Front Desk."),
  staff("syafiq", "Syafiq", "detailer", "kd", "02211", "Kota Damansara Detailer, PPF installer."),
  staff("ravi", "Ravi", "detailer", "kd", "02212", "Kota Damansara Detailer."),
  staff("hongwei", "Hong Wei", "detailer", "kd", "02213", "Kota Damansara Detailer."),
  staff("kavitha", "Kavitha", "branch_manager", "okr", "02301", "Old Klang Road Branch Manager."),
  staff("aina", "Aina", "front_desk", "okr", "02302", "Old Klang Road Front Desk."),
  staff("danial", "Danial", "detailer", "okr", "02311", "Old Klang Road Detailer."),
  staff("jason", "Jason", "detailer", "okr", "02312", "Old Klang Road Detailer."),
  staff("suresh", "Suresh", "detailer", "okr", "02313", "Old Klang Road Detailer."),
  staff("izzat", "Izzat", "detailer", "okr", "02314", "Old Klang Road Detailer."),
  staff("marcus", "Marcus", "sales", null, "02401", "Wheelersgate Automotives Sales. Sells Tan Mei Ling her C200."),
  staff("aisyah", "Aisyah", "sales", null, "02402", "Wheelersgate Automotives Sales."),
];

export const staffId = (key: string) => seedId(`login:staff:${key}`);
export const staffIn = (branch: BranchCode, role: StaffRole) =>
  STAFF.filter((p) => p.branch === branch && p.role === role);

export type Language = (typeof LANGUAGES)[number];

export type CustomerPersona = {
  key: "ahmad" | "tan" | "nurul" | "rajesh" | "lim" | "farah";
  name: string;
  phone: string;
  language: Language;
  story: string;
};

export const CUSTOMER_PERSONAS: CustomerPersona[] = [
  {
    key: "ahmad",
    name: "Ahmad Rizal",
    phone: "+601100001001",
    language: "en",
    story: "Gold member with a Civic and an X5. Books Fine Polish and Ceramic Coating for today.",
  },
  {
    key: "tan",
    name: "Tan Mei Ling",
    phone: "+601100001002",
    language: "zh-CN",
    story: "Buys the C200 from Marcus in the showroom, and joins WG Club through the sale.",
  },
  {
    key: "nurul",
    name: "Nurul Huda",
    phone: "+601100001003",
    language: "ms",
    story: "A Walk-in at Old Klang Road who never signed up. Her first sign-in claims 350 Points.",
  },
  {
    key: "rajesh",
    name: "Rajesh Kumar",
    phone: "+601100001004",
    language: "en",
    story: "Silver, 1,240 Points. 400 of them expire on 20 Dec, and his Myvi's Care Reminder is overdue.",
  },
  {
    key: "lim",
    name: "Lim Wei Ken",
    phone: "+601100001005",
    language: "en",
    story: "Black by the Owner's invitation. Three cars, one with a SunTek PPF Warranty.",
  },
  {
    key: "farah",
    name: "Farah Aziz",
    phone: "+601100001006",
    language: "en",
    story: "Her 1,050 Points are frozen while a Refund Request over coating haze waits for the Owner.",
  },
];

export const personaCustomerId = (key: CustomerPersona["key"]) => seedId(`customer:persona:${key}`);
export const personaLoginId = (key: CustomerPersona["key"]) => seedId(`login:customer:${key}`);
export const persona = (key: CustomerPersona["key"]) => CUSTOMER_PERSONAS.find((p) => p.key === key)!;
