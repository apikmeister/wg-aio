// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SecurityScreen } from "@/components/admin/security/security-screen";
import { SESSION, securityBody } from "./support/accountability";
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

const items = async (region: string) =>
  within(await screen.findByRole("region", { name: region })).getAllByRole("listitem");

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

  it("picks out the lockouts and what each one locked", async () => {
    renderInApp(<SecurityScreen />);
    const [locked] = await items("Lockouts");
    expect(within(locked!).getByText("No matching Login")).toBeTruthy();
    expect(within(locked!).getByText("Locked by the sign-in name")).toBeTruthy();
    expect(within(locked!).getByText("WG Club · Tue, 8 Dec 2026, 13:58")).toBeTruthy();
  });

  it("shows the active sessions on both sites, this one marked and without Revoke", async () => {
    renderInApp(<SecurityScreen />);
    const admin = await items("Active on WG Admin");
    expect(admin.map((s) => within(s).getByRole("heading").textContent)).toEqual(["Siew Ling", "Owner (demo)"]);
    expect(within(admin[0]!).getByText("Branch Manager · Unknown device")).toBeTruthy();
    expect(
      within(admin[0]!).getByText("Signed in Tue, 8 Dec 2026, 13:41 · Last active Tue, 8 Dec 2026, 14:05"),
    ).toBeTruthy();
    expect(within(admin[1]!).getByText("This session")).toBeTruthy();
    expect(within(admin[1]!).queryByRole("button", { name: /Revoke/ })).toBeNull();

    const [ahmad] = await items("Active on WG Club");
    expect(within(ahmad!).getByRole("heading", { name: "Ahmad Rizal" })).toBeTruthy();
    expect(within(ahmad!).getByText("Member · Mozilla/5.0 (iPhone)")).toBeTruthy();
    expect(within(ahmad!).getByRole("button", { name: "Revoke Ahmad Rizal's session" })).toBeTruthy();
  });

  it("revokes a session, which drops out of the list", async () => {
    backend.on("POST /api/admin/sessions/{id}/revoke", () => {
      const body = securityBody();
      security({ ...body, sessions: body.sessions.filter((s) => s.id !== SESSION.ahmad) });
      return { status: 204 };
    });
    renderInApp(<SecurityScreen />);
    const [ahmad] = await items("Active on WG Club");
    fireEvent.click(within(ahmad!).getByRole("button", { name: "Revoke Ahmad Rizal's session" }));

    expect(await screen.findByText("Ended Ahmad Rizal's session on WG Club.")).toBeTruthy();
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
    fireEvent.click(within(ahmad!).getByRole("button", { name: "Revoke Ahmad Rizal's session" }));
    expect(await screen.findByText("That session has already ended.")).toBeTruthy();
  });

  it("lists the baseline the server enforces", async () => {
    renderInApp(<SecurityScreen />);
    const baseline = (await items("Security baseline")).map((i) => i.textContent);
    expect(baseline).toEqual([
      "Passwords are at least 10 characters, hashed with argon2id.",
      "Sign-in locks for 15 minutes after 5 failed tries, per sign-in name and per network address.",
      "Sign-in codes are 6 digits, last 5 minutes and allow 3 tries.",
      "WG Club sessions last 30 days from the last visit.",
      "WG Admin sessions last 12 hours at most, and end after 30 minutes idle.",
      "Approving Points over 500, Refunds, role changes and price edits ask for the password again after 5 minutes.",
    ]);
  });

  it("says when nothing has happened and no one is signed in", async () => {
    security(securityBody({ events: [], sessions: [] }));
    renderInApp(<SecurityScreen />);
    expect(
      within(await screen.findByRole("region", { name: "Recent sign-ins" })).getByText("No sign-ins yet"),
    ).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Lockouts" })).getByText("No lockouts lately")).toBeTruthy();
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
    ["ms", "Keselamatan log masuk", "Aktif di WG Club", "Tarik balik sesi Ahmad Rizal"],
    ["zh-CN", "登录安全", "WG Club 上的活跃会话", "撤销 Ahmad Rizal 的会话"],
  ] as const)("reads in %s too", async (locale, title, club, revoke) => {
    renderInApp(<SecurityScreen />, locale);
    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy();
    const [ahmad] = await items(club);
    expect(within(ahmad!).getByRole("button", { name: revoke })).toBeTruthy();
  });
});
