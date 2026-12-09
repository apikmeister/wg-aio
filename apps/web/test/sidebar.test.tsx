import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { Sidebar } from "@/components/admin/sidebar";
import { labelForPath } from "@/lib/nav";
import en from "@/messages/en.json";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ refresh: () => {} }) }));

type Role = "owner" | "branch_manager" | "front_desk" | "detailer" | "sales";

const SIDEBARS: Record<Role, string[]> = {
  owner: [
    "Dashboard",
    "Board",
    "Check-in",
    "Jobs",
    "Quotations",
    "Customers",
    "Adjustment Requests",
    "Refund Requests",
    "Showroom",
    "Reports",
    "Today's takings",
    "Audit log",
    "Sign-in security",
    "Staff",
    "Settings",
    "Profile",
  ],
  branch_manager: [
    "Board",
    "Check-in",
    "Jobs",
    "Quotations",
    "Customers",
    "Adjustment Requests",
    "Refund Requests",
    "Reports",
    "Today's takings",
    "Audit log",
    "Staff",
    "Closed dates",
    "Profile",
  ],
  front_desk: ["Board", "Check-in", "Walk-ins", "Jobs", "Quotations", "Customers", "Today's takings", "Profile"],
  detailer: ["My Jobs", "Today's board", "Profile"],
  sales: ["Showroom", "Listings", "Enquiries", "Record a sale", "My sales", "Profile"],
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
  return [...nav.matchAll(/<(a|h3)\b[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => decode(m[2]!).trim());
}

function demoLinks(html: string) {
  const nav = html.match(/<nav[^>]*aria-label="Demo"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? "";
  return [...nav.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => [decode(m[2]!).trim(), m[1]]);
}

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
