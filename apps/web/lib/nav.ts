import type { STAFF_ROLES } from "@wg/contract";

export type StaffRole = (typeof STAFF_ROLES)[number];

// keys into the "nav" messages
export type NavLink = { label: string; href: string };
export type NavGroup = { label: string; items: NavLink[] };
export type NavEntry = NavLink | NavGroup;

export const isGroup = (e: NavEntry): e is NavGroup => "items" in e;

const link = (label: string, href: string): NavLink => ({ label, href });

const dashboard = link("dashboard", "/");
const board = link("board", "/board");
const checkIn = link("checkIn", "/check-in");
const walkIns = link("walkIns", "/walk-ins");
const jobs = link("jobs", "/jobs");
const quotations = link("quotations", "/quotations");
const customers = link("customers", "/customers");
const adjustments = link("adjustmentRequests", "/adjustments");
const refunds = link("refundRequests", "/refunds");
const showroom = link("showroom", "/showroom/listings");
const reports = link("reports", "/reports");
const audit = link("auditLog", "/audit");
const security = link("signInSecurity", "/security");
const staff = link("staff", "/staff");
const settings = link("settings", "/settings");
const closedDates = link("closedDates", "/settings/closed-dates");
const takings = link("takings", "/takings");
const myJobs = link("myJobs", "/my-jobs");
const todaysBoard = link("todaysBoard", "/board");
const mySales = link("mySales", "/showroom/my-sales");
const PROFILE = link("profile", "/profile");

const ROLE_NAV: Record<StaffRole, NavEntry[]> = {
  owner: [
    dashboard,
    board,
    checkIn,
    jobs,
    quotations,
    customers,
    adjustments,
    refunds,
    showroom,
    reports,
    takings,
    audit,
    security,
    staff,
    settings,
  ],
  branch_manager: [
    board,
    checkIn,
    jobs,
    quotations,
    customers,
    adjustments,
    refunds,
    reports,
    takings,
    audit,
    staff,
    closedDates,
  ],
  front_desk: [board, checkIn, walkIns, jobs, quotations, customers, takings],
  detailer: [myJobs, todaysBoard],
  sales: [
    {
      label: "showroom",
      items: [
        link("listings", "/showroom/listings"),
        link("enquiries", "/showroom/enquiries"),
        link("recordSale", "/showroom/sell"),
      ],
    },
    mySales,
  ],
};

export const sidebarFor = (role: StaffRole): NavEntry[] => [...ROLE_NAV[role], PROFILE];

// the roles the backend lets check a car in; the screens only use it to offer the way there
export const checksIn = (role: StaffRole) => role === "owner" || role === "branch_manager" || role === "front_desk";

export const homeFor = (role: StaffRole): string => {
  const first = ROLE_NAV[role][0]!;
  return isGroup(first) ? first.items[0]!.href : first.href;
};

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
