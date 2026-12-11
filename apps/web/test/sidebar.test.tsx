import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { Sidebar } from "@/components/admin/sidebar";
import { homeFor, isGroup, labelForPath, sidebarFor } from "@/lib/nav";
import en from "@/messages/en.json";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ refresh: () => {} }) }));

type Role = "owner" | "branch_manager" | "front_desk" | "detailer" | "sales";

// group headings are marked "# ", the rest are links, in order
const SIDEBARS: Record<Role, string[]> = {
  owner: [
    "Dashboard",
    "# Today",
    "Board",
    "Today",
    "Check-in",
    "Walk-ins",
    "Jobs",
    "# Customers",
    "Customers",
    "Quotations",
    "# Approvals",
    "Adjustment Requests",
    "Refund Requests",
    "# Money",
    "Today's takings",
    "Reports",
    "# Showroom",
    "Listings",
    "# Admin",
    "Staff",
    "Settings",
    "Audit log",
    "Sign-in security",
    "Profile",
  ],
  branch_manager: [
    "# Today",
    "Board",
    "Today",
    "Check-in",
    "Walk-ins",
    "Jobs",
    "# Customers",
    "Customers",
    "Quotations",
    "# Approvals",
    "Adjustment Requests",
    "Refund Requests",
    "# Money",
    "Today's takings",
    "Reports",
    "# Admin",
    "Staff",
    "Closed dates",
    "Audit log",
    "Profile",
  ],
  front_desk: [
    "# Today",
    "Board",
    "Today",
    "Check-in",
    "Walk-ins",
    "Jobs",
    "# Customers",
    "Customers",
    "Quotations",
    "# Money",
    "Today's takings",
    "Profile",
  ],
  detailer: ["# Today", "My Jobs", "Today's board", "Profile"],
  sales: ["# Showroom", "Listings", "Enquiries", "Record a sale", "My sales", "Profile"],
};

const decode = (s: string) =>
  s
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/<[^>]+>/g, "");

function render(role: Role, demoMode = false) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en}>
      <Sidebar role={role} demoMode={demoMode} rootOrigin="http://localhost:3000" />
    </NextIntlClientProvider>,
  );
}

// the visible entries of the main nav, in order: links and group headings
function mainEntries(html: string) {
  const nav = html.match(/<nav[^>]*aria-label="Main"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? "";
  return [...nav.matchAll(/<(a|h3)\b[^>]*>([\s\S]*?)<\/\1>/g)].map(
    (m) => `${m[1] === "h3" ? "# " : ""}${decode(m[2]!).trim()}`,
  );
}

function demoLinks(html: string) {
  const nav = html.match(/<nav[^>]*aria-label="Demo"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? "";
  return [...nav.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => [decode(m[2]!).trim(), m[1]]);
}

// each role's links by address, groups as { group: [addresses] }
const shape = (role: Role) =>
  sidebarFor(role).map((e) => (isGroup(e) ? { [e.label]: e.items.map((l) => l.href) } : e.href));

describe("each role's sidebar", () => {
  const TODAY = ["/board", "/today", "/check-in", "/walk-ins", "/jobs"];
  const CUSTOMERS = ["/customers", "/quotations"];
  const APPROVALS = ["/adjustments", "/refunds"];
  const MONEY = ["/takings", "/reports"];

  it("gives the Owner the Dashboard, then the day, Customers, approvals, money, Showroom and admin", () => {
    expect(shape("owner")).toEqual([
      "/",
      { today: TODAY },
      { customers: CUSTOMERS },
      { approvals: APPROVALS },
      { money: MONEY },
      { showroom: ["/showroom/listings"] },
      { admin: ["/staff", "/settings", "/audit", "/security"] },
      "/profile",
    ]);
  });

  it("gives a Branch Manager the same groups, with Closed dates for Settings and no Sign-in security", () => {
    expect(shape("branch_manager")).toEqual([
      { today: TODAY },
      { customers: CUSTOMERS },
      { approvals: APPROVALS },
      { money: MONEY },
      { admin: ["/staff", "/settings/closed-dates", "/audit"] },
      "/profile",
    ]);
  });

  it("gives the Front Desk the day, Customers and today's takings", () => {
    expect(shape("front_desk")).toEqual([{ today: TODAY }, { customers: CUSTOMERS }, { money: ["/takings"] }, "/profile"]);
  });

  it("gives a Detailer their Jobs and the board, and Sales the Showroom", () => {
    expect(shape("detailer")).toEqual([{ today: ["/my-jobs", "/board"] }, "/profile"]);
    expect(shape("sales")).toEqual([
      { showroom: ["/showroom/listings", "/showroom/enquiries", "/showroom/sell", "/showroom/my-sales"] },
      "/profile",
    ]);
  });

  it("still lands each role where it did", () => {
    expect((["owner", "branch_manager", "front_desk", "detailer", "sales"] as const).map(homeFor)).toEqual([
      "/",
      "/board",
      "/board",
      "/my-jobs",
      "/showroom/listings",
    ]);
  });
});

describe("admin sidebar", () => {
  for (const role of Object.keys(SIDEBARS) as Role[]) {
    it(`shows the right entries for ${role}`, () => {
      expect(mainEntries(render(role))).toEqual(SIDEBARS[role]);
    });

    it(`gives ${role} a Profile link`, () => {
      expect(render(role)).toMatch(/<a\b[^>]*href="\/profile"[^>]*>[\s\S]*?Profile/);
    });
  }

  it("groups the Sales Showroom pages under one heading", () => {
    const html = render("sales");
    expect(html).toMatch(/<h3\b[^>]*>Showroom<\/h3>/);
    for (const href of ["/showroom/listings", "/showroom/enquiries", "/showroom/sell", "/showroom/my-sales"]) {
      expect(html).toContain(`href="${href}"`);
    }
  });

  it("links the demo pages in the footer only in Demo Mode", () => {
    expect(demoLinks(render("owner"))).toEqual([]);
    expect(demoLinks(render("owner", true))).toEqual([
      ["Demo Hub", "http://localhost:3000/demo"],
      ["Dev Inbox", "http://localhost:3000/demo/inbox"],
      ["Roadmap", "http://localhost:3000/demo/roadmap"],
      ["How it's built and run", "http://localhost:3000/demo/how-its-built"],
    ]);
  });

  it("titles a page from the signed-in role's own sidebar", () => {
    expect(labelForPath("/board", "detailer")).toBe("todaysBoard");
    expect(labelForPath("/board", "owner")).toBe("board");
    expect(labelForPath("/profile", "sales")).toBe("profile");
    expect(labelForPath("/reports", "detailer")).toBeUndefined();
    expect(labelForPath("/takings", "owner")).toBe("takings");
    expect(labelForPath("/takings", "branch_manager")).toBe("takings");
    expect(labelForPath("/takings", "sales")).toBeUndefined();
  });
});
