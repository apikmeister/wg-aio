// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ReferralScreen } from "@/components/club/referral";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { referralBody } from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/referral" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const referral = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/club/referral", { status: 200, body: referralBody(over) });

beforeEach(() => {
  backend.reset();
  referral();
});

describe("the Referral page", () => {
  it("shows the code and link exactly as the server gives them", async () => {
    renderInApp(<ReferralScreen />);
    const share = await screen.findByRole("region", { name: "Your code" });
    expect(within(share).getByText("K7RW2MPA")).toBeTruthy();
    expect(within(share).getByText("https://root.example.test/?ref=K7RW2MPA")).toBeTruthy();
  });

  it("copies the server's link", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderInApp(<ReferralScreen />);
    const share = await screen.findByRole("region", { name: "Your code" });

    fireEvent.click(within(share).getByRole("button", { name: "Copy link" }));

    expect(await within(share).findByText("Link copied.")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith("https://root.example.test/?ref=K7RW2MPA");
  });

  it("sends the code and link through WhatsApp, and through the phone's share sheet where there is one", async () => {
    const share = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    renderInApp(<ReferralScreen />);
    const card = await screen.findByRole("region", { name: "Your code" });
    const text =
      "Join WG Club with my code K7RW2MPA and we both earn Points after your first visit: https://root.example.test/?ref=K7RW2MPA";

    const whatsapp = within(card).getByRole("link", { name: "Send on WhatsApp" });
    expect(whatsapp.getAttribute("href")).toBe(`https://wa.me/?text=${encodeURIComponent(text)}`);
    fireEvent.click(within(card).getByRole("button", { name: "Share" }));
    await waitFor(() => expect(share).toHaveBeenCalledWith({ text }));
    Reflect.deleteProperty(navigator, "share");
  });

  it("shows the Points earned as the server totals them, and who joined", async () => {
    renderInApp(<ReferralScreen />);
    const earned = await screen.findByRole("region", { name: "Points earned" });
    expect(within(earned).getByText("1,234")).toBeTruthy();

    const rows = within(screen.getByRole("list", { name: "Who joined" })).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText("New Customer")).toBeTruthy();
    expect(within(rows[0]!).getByText("Waiting for their first visit")).toBeTruthy();
    expect(within(rows[0]!).getByText(/Joined .*8 Dec 2026/)).toBeTruthy();
    expect(within(rows[1]!).getByText("Demo Driver")).toBeTruthy();
    expect(within(rows[1]!).getByText("Rewarded")).toBeTruthy();
    expect(within(rows[1]!).getByText("+300 Points")).toBeTruthy();
  });

  it("says who referred the Customer, when someone did", async () => {
    referral({ referredBy: { name: "Demo Driver" } });
    renderInApp(<ReferralScreen />);
    expect(await screen.findByText("You joined with Demo Driver's code.")).toBeTruthy();
  });

  it("says when no one has joined yet, still showing the code", async () => {
    referral({ joined: [], pointsEarned: 0 });
    renderInApp(<ReferralScreen />);
    expect(await screen.findByText("No one has joined with your code yet")).toBeTruthy();
    expect(screen.getByText("K7RW2MPA")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Who joined" })).toBeNull();
  });

  it("shows a skeleton while loading", async () => {
    let release = () => {};
    backend.on(
      "GET /api/club/referral",
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 200, body: referralBody() });
        }),
    );
    renderInApp(<ReferralScreen />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/club/referral")).toHaveLength(1));
    release();
    expect(await screen.findByRole("region", { name: "Your code" })).toBeTruthy();
  });

  it("shows the problem, its trace id and a retry", async () => {
    backend.on("GET /api/club/referral", problemReply("internal", 500));
    renderInApp(<ReferralScreen />);
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();

    referral();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "Your code" })).toBeTruthy();
  });

  it("speaks the reader's language", async () => {
    renderInApp(<ReferralScreen />, "ms");
    expect(await screen.findByRole("region", { name: "Kod anda" })).toBeTruthy();
    expect(screen.getByText("Pelanggan baharu")).toBeTruthy();
  });
});
