import type { STAFF_ROLES } from "@wg/contract";

export type StaffRole = (typeof STAFF_ROLES)[number];

// keys into the "nav" messages
export type NavLink = { label: string; href: string };
export type NavGroup = { label: string; items: NavLink[] };
export type NavEntry = NavLink | NavGroup;

export const isGroup = (e: NavEntry): e is NavGroup => "items" in e;

const link = (label: string, href: string): NavLink => ({ label, href });
const group = (label: string, ...items: NavLink[]): NavGroup => ({ label, items });

const dashboard = link("dashboard", "/");
const board = link("board", "/board");
const today = link("todaysJobs", "/today");
const checkIn = link("checkIn", "/check-in");
const walkIns = link("walkIns", "/walk-ins");
const jobs = link("jobs", "/jobs");
const quotations = link("quotations", "/quotations");
const customers = link("customers", "/customers");
const adjustments = link("adjustmentRequests", "/adjustments");
const refunds = link("refundRequests", "/refunds");
const listings = link("listings", "/showroom/listings");
const enquiries = link("enquiries", "/showroom/enquiries");
const reports = link("reports", "/reports");
const audit = link("auditLog", "/audit");
const security = link("signInSecurity", "/security");
const staff = link("staff", "/staff");
const settings = link("settings", "/settings");
const closedDates = link("closedDates", "/settings/closed-dates");
const takings = link("takings", "/takings");
const myJobs = link("myJobs", "/my-jobs");
export const PROFILE = link("profile", "/profile");

const theDay = group("today", board, today, checkIn, walkIns, jobs);
const theCustomers = group("customers", customers, quotations);
const approvals = group("approvals", adjustments, refunds);

const ROLE_NAV: Record<StaffRole, NavEntry[]> = {
  owner: [
    dashboard,
    theDay,
    theCustomers,
    approvals,
    group("money", takings, reports),
    group("showroom", listings, enquiries),
    group("admin", staff, settings, audit, security),
  ],
  branch_manager: [
    theDay,
    theCustomers,
    approvals,
    group("money", takings, reports),
    group("admin", staff, closedDates, audit),
  ],
  front_desk: [theDay, theCustomers, group("money", takings)],
  detailer: [group("today", myJobs, board)],
  sales: [
    group("showroom", listings, enquiries, link("recordSale", "/showroom/sell"), link("mySales", "/showroom/my-sales")),
  ],
};

// the work; Profile sits apart at the foot of the menu
export const navFor = (role: StaffRole): NavEntry[] => ROLE_NAV[role];

export const sidebarFor = (role: StaffRole): NavEntry[] => [...ROLE_NAV[role], PROFILE];

// the roles the backend lets check a car in; the screens only use it to offer the way there
export const checksIn = (role: StaffRole) => role === "owner" || role === "branch_manager" || role === "front_desk";

// where a role starts: the Owner's Dashboard, else the first sidebar item
export const homeLinkFor = (role: StaffRole): NavLink => {
  const first = ROLE_NAV[role][0]!;
  return isGroup(first) ? first.items[0]! : first;
};

export const homeFor = (role: StaffRole): string => homeLinkFor(role).href;

export const DEMO_LINKS: NavLink[] = [
  link("demoHub", "/demo"),
  link("devInbox", "/demo/inbox"),
  link("roadmap", "/demo/roadmap"),
  link("howItsBuilt", "/demo/how-its-built"),
];

// the label of a page in this role's own sidebar, for the placeholder screens
export const labelForPath = (path: string, role: StaffRole): string | undefined => {
  for (const e of sidebarFor(role)) {
    for (const l of isGroup(e) ? e.items : [e]) if (l.href === path) return l.label;
  }
  return undefined;
};
