// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SecurityScreen } from "@/components/admin/security/security-screen";
import { SESSION, securityBaseline, securityBody } from "./support/accountability";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/security",
}));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const security = (body: Record<string, unknown>) => backend.on("GET /api/admin/security", { status: 200, body });

beforeEach(() => {
  backend.reset();
  security(securityBody());
});

// the people listed, each a card with their sessions inside
const items = async (region: string) =>
  within(await screen.findByRole("region", { name: region }))
    .getAllByRole("listitem")
    .filter((li) => !li.parentElement?.closest("li"));
const endFor = (card: HTMLElement, name: string) => within(card).getByRole("button", { name });

describe("Sign-in security", () => {
  it("lists the recent sign-ins and failures, newest first, on real time", async () => {
    renderInApp(<SecurityScreen />);
    const [locked, failed, signedIn] = await items("Recent sign-ins");
    expect(within(signedIn!).getByText("Signed in")).toBeTruthy();
    expect(within(signedIn!).getByText("Owner (demo)")).toBeTruthy();
    expect(within(signedIn!).getByText("WG Admin · Tue, 8 Dec 2026, 13:30")).toBeTruthy();
    expect(within(failed!).getByText("Sign-in failed")).toBeTruthy();
    expect(within(failed!).getByText("Siew Ling")).toBeTruthy();
    expect(within(locked!).getByText("Locked out")).toBeTruthy();
    expect(within(locked!).getByText("No matching Login")).toBeTruthy();
    expect(within(locked!).getByText("WG Club · Tue, 8 Dec 2026, 13:58")).toBeTruthy();
  });

  it("lists the lockouts the server says are still in force, and when each unlocks", async () => {
    renderInApp(<SecurityScreen />);
    const [club, password] = await items("Lockouts");
    expect(within(club!).getByText("No matching Login")).toBeTruthy();
    expect(within(club!).getByText("Locked by the sign-in name")).toBeTruthy();
    expect(within(club!).getByText("WG Club · Tue, 8 Dec 2026, 13:58 · Unlocks at 14:13")).toBeTruthy();
    // not among the recent events, but still locked
    expect(within(password!).getByText("Siew Ling")).toBeTruthy();
    expect(within(password!).getByText("Password re-entry locked")).toBeTruthy();
    expect(within(password!).getByText("WG Admin · Tue, 8 Dec 2026, 14:02 · Unlocks at 14:17")).toBeTruthy();
  });

  it("shows the active sessions on both sites by person, this one marked and with no way to end it", async () => {
    renderInApp(<SecurityScreen />);
    const admin = await items("Active on WG Admin");
    expect(admin.map((s) => within(s).getByRole("heading").textContent)).toEqual(["Siew Ling", "Owner (demo)"]);
    expect(within(admin[0]!).getByText("Branch Manager")).toBeTruthy();
    expect(within(admin[0]!).getByText("Unknown device")).toBeTruthy();
    expect(
      within(admin[0]!).getByText("Signed in Tue, 8 Dec 2026, 13:41 · Last active Tue, 8 Dec 2026, 14:05"),
    ).toBeTruthy();
    expect(within(admin[1]!).getByText("This session")).toBeTruthy();
    expect(within(admin[1]!).queryByRole("button", { name: /End/ })).toBeNull();

    const [ahmad] = await items("Active on WG Club");
    expect(within(ahmad!).getByRole("heading", { name: "Ahmad Rizal" })).toBeTruthy();
    expect(within(ahmad!).getByText("Customer")).toBeTruthy();
    expect(within(ahmad!).getByText("iPhone")).toBeTruthy();
    expect(endFor(ahmad!, "End Ahmad Rizal's session on iPhone")).toBeTruthy();
  });

  it("puts one person's devices in one card", async () => {
    const body = securityBody();
    const ahmad = body.sessions.find((s) => s.id === SESSION.ahmad)!;
    security({
      ...body,
      sessions: [...body.sessions, { ...ahmad, id: SESSION.ahmadLaptop, device: "Mozilla/5.0 (Macintosh)" }],
    });
    renderInApp(<SecurityScreen />);
    const club = await items("Active on WG Club");
    expect(club).toHaveLength(1);
    expect(within(club[0]!).getByText("· 2 devices")).toBeTruthy();
    expect(within(club[0]!).getAllByRole("button", { name: /^End Ahmad Rizal's session/ })).toHaveLength(2);
  });

  it("asks before ending a session, and keeps it when told to", async () => {
    renderInApp(<SecurityScreen />);
    const [ahmad] = await items("Active on WG Club");
    fireEvent.click(endFor(ahmad!, "End Ahmad Rizal's session on iPhone"));
    const ask = within(ahmad!).getByRole("group", { name: "End Ahmad Rizal's session on iPhone?" });
    expect(within(ask).getByText("Sign Ahmad Rizal out on this device?")).toBeTruthy();
    fireEvent.click(within(ask).getByRole("button", { name: "Keep it" }));
    expect(within(ahmad!).queryByRole("group")).toBeNull();
    expect(backend.callsTo("POST /api/admin/sessions/{id}/revoke")).toHaveLength(0);
  });

  it("revokes a session, which drops out of the list", async () => {
    backend.on("POST /api/admin/sessions/{id}/revoke", () => {
      const body = securityBody();
      security({ ...body, sessions: body.sessions.filter((s) => s.id !== SESSION.ahmad) });
      return { status: 204 };
    });
    renderInApp(<SecurityScreen />);
    const [ahmad] = await items("Active on WG Club");
    fireEvent.click(endFor(ahmad!, "End Ahmad Rizal's session on iPhone"));
    fireEvent.click(within(ahmad!).getByRole("button", { name: "Yes, end it" }));

    const ended = await screen.findByRole("status", { name: "Session ended" });
    expect(within(ended).getByText("Ended Ahmad Rizal's session on WG Club.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/sessions/{id}/revoke").map((c) => c.path)).toEqual([
      `/api/admin/sessions/${SESSION.ahmad}/revoke`,
    ]);
    const club = await screen.findByRole("region", { name: "Active on WG Club" });
    await waitFor(() => expect(within(club).getByText("No one is signed in here")).toBeTruthy());
  });

  it("says when a session was already gone", async () => {
    backend.on("POST /api/admin/sessions/{id}/revoke", problemReply("not-found", 404));
    renderInApp(<SecurityScreen />);
    const [ahmad] = await items("Active on WG Club");
    fireEvent.click(endFor(ahmad!, "End Ahmad Rizal's session on iPhone"));
    fireEvent.click(within(ahmad!).getByRole("button", { name: "Yes, end it" }));
    expect(await screen.findByText("That session has already ended.")).toBeTruthy();
  });

  it("lists the baseline the server enforces, re-entry included", async () => {
    security(
      securityBody({
        baseline: {
          ...securityBaseline(),
          reauth: { minutes: 7, adjustmentsOver: 600, actions: ["adjustments_over_limit", "customer_merge"] },
        },
      }),
    );
    renderInApp(<SecurityScreen />);
    const baseline = await screen.findByRole("region", { name: "Security baseline" });
    for (const line of [
      "Passwords are at least 10 characters and are stored scrambled, never as typed.",
      "Sign-in locks for 15 minutes after 5 wrong passwords for one sign-in name, or 20 from one network address.",
      "Sign-in codes are 6 digits, last 5 minutes and allow 3 tries.",
      "WG Club sessions last 30 days from the last visit.",
      "WG Admin sessions last 12 hours at most, and end after 30 minutes idle.",
    ]) {
      expect(within(baseline).getByText(line)).toBeTruthy();
    }
    const reauth = within(baseline).getByRole("list", {
      name: "Password re-entry within the last 7 minutes is needed for:",
    });
    expect(
      within(reauth)
        .getAllByRole("listitem")
        .map((i) => i.textContent),
    ).toEqual(["approving Adjustment Requests over 600, and the Owner's own adjustments over 600", "Customer Merge"]);
  });

  it("names every action the server asks the password again for", async () => {
    renderInApp(<SecurityScreen />);
    const reauth = await screen.findByRole("list", {
      name: "Password re-entry within the last 5 minutes is needed for:",
    });
    expect(
      within(reauth)
        .getAllByRole("listitem")
        .map((i) => i.textContent),
    ).toEqual([
      "approving Adjustment Requests over 500, and the Owner's own adjustments over 500",
      "Staff role changes",
      "approving Refund Requests",
      "Customer Merge",
      "edits to Booking Terms or prices",
      "setting a Manager PIN",
    ]);
  });

  it("says when nothing has happened and no one is signed in", async () => {
    security(securityBody({ events: [], sessions: [], lockouts: [] }));
    renderInApp(<SecurityScreen />);
    expect(
      within(await screen.findByRole("region", { name: "Recent sign-ins" })).getByText("No sign-ins yet"),
    ).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Lockouts" })).getByText("Nobody is locked out")).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "Active on WG Admin" })).getByText("No one is signed in here"),
    ).toBeTruthy();
  });

  it("shows a skeleton while loading, and a retry when loading fails", async () => {
    backend.on("GET /api/admin/security", problemReply("internal", 500));
    renderInApp(<SecurityScreen />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText("Trace ID: trace-0000")).toBeTruthy();
    security(securityBody());
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await items("Recent sign-ins")).toHaveLength(3);
  });

  it("refuses anyone but the Owner", async () => {
    backend.on("GET /api/admin/security", problemReply("forbidden", 403));
    renderInApp(<SecurityScreen />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
  });

  it.each([
    ["ms", "Keselamatan log masuk", "Aktif di WG Club", "Tamatkan sesi Ahmad Rizal pada iPhone", "Pelanggan"],
    ["zh-CN", "登录安全", "WG Club 上的活跃会话", "结束 Ahmad Rizal 在 iPhone 上的会话", "客户"],
  ] as const)("reads in %s too", async (locale, title, club, revoke, customer) => {
    renderInApp(<SecurityScreen />, locale);
    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy();
    const [ahmad] = await items(club);
    expect(within(ahmad!).getByRole("button", { name: revoke })).toBeTruthy();
    expect(within(ahmad!).getByText(customer)).toBeTruthy();
  });
});
