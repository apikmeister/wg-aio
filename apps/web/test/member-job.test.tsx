// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AgreedWorkApproval } from "@/components/club/jobs/agreed-work-approval";
import { JobTracker } from "@/components/club/jobs/job-tracker";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { CHECKOUT, myt } from "./support/club";
import {
  JOB,
  PHOTO,
  VOUCHER,
  clubAgreedWorkBody,
  pricedBillBody,
  clubJobBody,
  photoBody,
  voucherBody,
} from "./support/jobs";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => `/jobs/${JOB}` }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
});

const REPLACED = "The Branch changed this again. Check the new version before you decide.";
const REFRESH_FAILED = "Couldn't refresh just now. This is the last update; we'll keep trying.";

const work = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/club/jobs/{id}/agreed-work", { status: 200, body: clubAgreedWorkBody(over) });

describe("Agreed Work approval", () => {
  it("shows what changed, the old and new totals from the server, and why", async () => {
    work();
    renderInApp(<AgreedWorkApproval id={JOB} />);
    expect(await screen.findByRole("heading", { level: 1, name: "The Branch wants to change the work" })).toBeTruthy();

    const why = screen.getByRole("region", { name: "Why" });
    expect(within(why).getByText("Scratch on the rear bumper")).toBeTruthy();
    const changes = screen.getByRole("region", { name: "What changed" });
    const added = within(changes).getByRole("listitem", { name: /Bumper scratch touch-up/ });
    expect(within(added).getByText("Added")).toBeTruthy();
    expect(within(added).getByText("RM 81.00")).toBeTruthy();
    // what stays the same is one line, not a row each
    expect(within(changes).getAllByRole("listitem")).toHaveLength(1);
    expect(within(changes).getByText(/^Staying the same: Fine Polish/)).toBeTruthy();

    const totals = screen.getByRole("region", { name: "Totals" });
    expect(within(totals).getByText("RM 1,050.00")).toBeTruthy();
    expect(within(totals).getByText("RM 1,131.00")).toBeTruthy();
    expect(within(totals).getByText("Before your Tier discount.")).toBeTruthy();
  });

  it("marks a booked Service that was taken out", async () => {
    work({ lines: [clubAgreedWorkBody().bookedLines[0]], totalSen: 52000 });
    renderInApp(<AgreedWorkApproval id={JOB} />);
    const changes = await screen.findByRole("region", { name: "What changed" });
    const removed = within(changes).getByRole("listitem", { name: /Ceramic Coating/ });
    expect(within(removed).getByText("Removed")).toBeTruthy();
  });

  it("sends Agree for the version shown, then points to the Job tracker", async () => {
    work();
    backend.on("POST /api/club/jobs/{id}/agreed-work/{version}/decide", {
      status: 200,
      body: clubAgreedWorkBody({ status: "agreed", approval: "in_app", awaitingCustomer: false }),
    });
    renderInApp(<AgreedWorkApproval id={JOB} />);
    fireEvent.click(await screen.findByRole("button", { name: "Agree" }));

    expect(await screen.findByRole("heading", { name: "Thanks, it's agreed" })).toBeTruthy();
    const [call] = backend.callsTo("POST /api/club/jobs/{id}/agreed-work/{version}/decide");
    expect(call?.path).toBe(`/api/club/jobs/${JOB}/agreed-work/1/decide`);
    expect(call?.body).toEqual({ decision: "agree" });
    expect(screen.getByRole("link", { name: "Follow your Job" }).getAttribute("href")).toBe(`/jobs/${JOB}`);
    expect(screen.queryByRole("button", { name: "Agree" })).toBeNull();
  });

  it("sends Decline and says what happens next", async () => {
    work();
    backend.on("POST /api/club/jobs/{id}/agreed-work/{version}/decide", {
      status: 200,
      body: clubAgreedWorkBody({ status: "declined", awaitingCustomer: false }),
    });
    renderInApp(<AgreedWorkApproval id={JOB} />);
    fireEvent.click(await screen.findByRole("button", { name: "Decline" }));
    expect(await screen.findByRole("heading", { name: "You declined the change" })).toBeTruthy();
    expect(backend.callsTo("POST /api/club/jobs/{id}/agreed-work/{version}/decide")[0]?.body).toEqual({
      decision: "decline",
    });
  });

  it("shows an earlier decision without the buttons", async () => {
    work({ status: "agreed", approval: "in_person", awaitingCustomer: false });
    renderInApp(<AgreedWorkApproval id={JOB} />);
    expect(await screen.findByRole("heading", { name: "Thanks, it's agreed" })).toBeTruthy();
    expect(screen.getByText("You agreed at the Branch.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Agree" })).toBeNull();
  });

  it("shows the newer version when the Branch replaced the one on screen", async () => {
    work();
    backend.on("POST /api/club/jobs/{id}/agreed-work/{version}/decide", problemReply("agreed-work-closed", 409));
    renderInApp(<AgreedWorkApproval id={JOB} />);
    await screen.findByRole("button", { name: "Agree" });
    work({ version: 2, totalSen: 121200 });
    fireEvent.click(screen.getByRole("button", { name: "Agree" }));

    expect(await screen.findByText(REPLACED)).toBeTruthy();
    expect(await screen.findByText("RM 1,212.00")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Agree" }));
    await waitFor(() =>
      expect(backend.callsTo("POST /api/club/jobs/{id}/agreed-work/{version}/decide")).toHaveLength(2),
    );
    expect(backend.callsTo("POST /api/club/jobs/{id}/agreed-work/{version}/decide")[1]?.path).toBe(
      `/api/club/jobs/${JOB}/agreed-work/2/decide`,
    );
  });

  it("shows a newer version, or a yes given at the counter, without a tap", { timeout: 15_000 }, async () => {
    work();
    renderInApp(<AgreedWorkApproval id={JOB} />);
    await screen.findByRole("button", { name: "Agree" });
    expect(screen.queryByText(REPLACED)).toBeNull();

    work({ version: 2, totalSen: 121200 });
    expect(await screen.findByText(REPLACED, {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByText("RM 1,212.00")).toBeTruthy();

    work({ version: 2, totalSen: 121200, status: "agreed", approval: "in_person", awaitingCustomer: false });
    expect(await screen.findByText("You agreed at the Branch.", {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Agree" })).toBeNull();
    expect(backend.callsTo("POST /api/club/jobs/{id}/agreed-work/{version}/decide")).toHaveLength(0);
  });

  it("says the work is as booked, with nothing to thank for, when it never changed", async () => {
    const booked = clubAgreedWorkBody().bookedLines;
    const sum = clubAgreedWorkBody().bookedTotalSen;
    work({ status: "agreed", approval: "price_down", awaitingCustomer: false, lines: booked, totalSen: sum });
    renderInApp(<AgreedWorkApproval id={JOB} />);
    expect(await screen.findByRole("heading", { level: 1, name: "The work is as you booked" })).toBeTruthy();
    expect(screen.queryByText(/Thanks|nothing to approve|What changed/)).toBeNull();
    expect(screen.getByRole("link", { name: "Follow your Job" })).toBeTruthy();
  });

  it("says when the Job isn't there", async () => {
    backend.on("GET /api/club/jobs/{id}/agreed-work", problemReply("not-found", 404));
    renderInApp(<AgreedWorkApproval id={JOB} />);
    expect(await screen.findByText("We couldn't find this Job.")).toBeTruthy();
  });

  it("offers a retry with the trace ID when loading fails", async () => {
    backend.on("GET /api/club/jobs/{id}/agreed-work", problemReply("internal", 500));
    renderInApp(<AgreedWorkApproval id={JOB} />);
    expect(await screen.findByText("Trace ID: trace-0000")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("reads in Bahasa Melayu and Chinese", async () => {
    work();
    const { unmount } = renderInApp(<AgreedWorkApproval id={JOB} />, "ms");
    expect(await screen.findByRole("button", { name: "Setuju" })).toBeTruthy();
    expect(screen.getByText(/Pengilatan Halus/)).toBeTruthy();
    unmount();
    renderInApp(<AgreedWorkApproval id={JOB} />, "zh-CN");
    expect(await screen.findByRole("button", { name: "同意" })).toBeTruthy();
    expect(screen.getByText(/精细抛光/)).toBeTruthy();
  });

  it("marks a Service whose price changed, with the booked price", async () => {
    const [polish, coating] = clubAgreedWorkBody().bookedLines;
    work({ lines: [{ ...polish!, priceSen: polish!.priceSen + 5000 }, coating] });
    renderInApp(<AgreedWorkApproval id={JOB} />);
    const changes = await screen.findByRole("region", { name: "What changed" });
    const repriced = within(changes).getByRole("listitem", { name: /Fine Polish/ });
    expect(within(repriced).getByText("New price")).toBeTruthy();
    expect(within(repriced).getByText(/Was/)).toBeTruthy();
  });

  it("titles the page by where the change stands", async () => {
    work({ status: "declined", awaitingCustomer: false });
    renderInApp(<AgreedWorkApproval id={JOB} />);
    expect(await screen.findByRole("heading", { level: 1, name: "You kept the work you booked" })).toBeTruthy();
  });
});

const job = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/club/jobs/{id}", { status: 200, body: clubJobBody(over) });

describe("Job tracker", () => {
  it("shows the steps so far, who is on it and the before photos", async () => {
    job();
    renderInApp(<JobTracker id={JOB} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Honda Civic FE" })).toBeTruthy();
    expect(screen.getByText(/WXY 8812/)).toBeTruthy();
    expect(screen.getByText("Amir is working on it.")).toBeTruthy();
    expect(screen.getByText("Ready around 20:30")).toBeTruthy();

    const steps = screen.getByRole("list", { name: "Steps" });
    const items = within(steps).getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual([
      expect.stringContaining("Checked in"),
      expect.stringContaining("In progress"),
      expect.stringContaining("Quality check"),
      expect.stringContaining("Ready"),
      expect.stringContaining("Collected"),
    ]);
    expect(items[0]!.textContent).toContain("10:04");
    expect(items[1]!.getAttribute("aria-current")).toBe("step");

    const photos = screen.getByRole("region", { name: "Before photos" });
    const images = within(photos).getAllByRole("img");
    expect(images.map((i) => i.getAttribute("src"))).toEqual([0, 1, 2].map((n) => photoBody(n as 0).url));
    expect(screen.queryByRole("link", { name: /approve/i })).toBeNull();
  });

  it("asks for the Customer's decision while a change waits for it", async () => {
    job({
      step: "checked_in",
      detailerName: null,
      steps: [{ step: "checked_in", at: "2026-12-12T02:04:00.000Z" }],
      agreedWork: { version: 1, status: "proposed", awaitingCustomer: true },
      photos: [photoBody(0)],
    });
    renderInApp(<JobTracker id={JOB} />);
    const link = await screen.findByRole("link", { name: "Review the change" });
    expect(link.getAttribute("href")).toBe(`/jobs/${JOB}/agreed-work`);
    expect(screen.queryByText(/is working on it/)).toBeNull();
  });

  it(
    "keeps a photo's link while it's still good, so the picture doesn't reload on every poll",
    { timeout: 10_000 },
    async () => {
      job();
      renderInApp(<JobTracker id={JOB} />);
      await screen.findAllByRole("img");
      job({ photos: [{ ...photoBody(0), url: "https://bucket.example.test/fresh" }, photoBody(1), photoBody(2)] });
      await waitFor(() => expect(backend.callsTo("GET /api/club/jobs/{id}").length).toBeGreaterThan(1), {
        timeout: 5000,
      });
      expect(screen.getAllByRole("img")[0]!.getAttribute("src")).toBe(photoBody(0).url);
      expect(PHOTO).toHaveLength(3);
    },
  );

  it("keeps polling after a failed refresh, and says the screen may be behind", { timeout: 15_000 }, async () => {
    job({ detailerName: null });
    renderInApp(<JobTracker id={JOB} />);
    await screen.findByRole("list", { name: "Steps" });
    expect(screen.queryByText(/is working on it/)).toBeNull();
    backend.on("GET /api/club/jobs/{id}", problemReply("internal", 500));
    expect(await screen.findByText(REFRESH_FAILED, {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Steps" })).toBeTruthy();

    job();
    expect(await screen.findByText("Amir is working on it.", {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.queryByText(REFRESH_FAILED)).toBeNull();
  });

  it("shows a skeleton while loading, and a not-found message", async () => {
    backend.on("GET /api/club/jobs/{id}", problemReply("not-found", 404));
    renderInApp(<JobTracker id={JOB} />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("We couldn't find this Job.")).toBeTruthy();
  });
});

const ready = (over: Record<string, unknown> = {}) =>
  job({
    step: "ready",
    steps: [
      { step: "checked_in", at: myt("2026-12-12", "10:04") },
      { step: "in_progress", at: myt("2026-12-12", "10:12") },
      { step: "qc", at: myt("2026-12-12", "20:10") },
      { step: "ready", at: myt("2026-12-12", "20:30") },
    ],
    ...over,
  });
const bill = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/club/jobs/{id}/bill", (call) => ({ status: 200, body: pricedBillBody(call.query, over) }));
const billRows = async () => {
  const table = await screen.findByRole("table", { name: "Your bill" });
  return within(table)
    .getAllByRole("row")
    .map((r) => r.textContent?.replace(/\s+/g, " "));
};
const checkoutBody = (over: Record<string, unknown> = {}) => ({
  id: CHECKOUT,
  jobId: JOB,
  amountSen: 79750,
  status: "open",
  expiresAt: myt("2026-12-12", "20:45"),
  secondsLeft: 900,
  methods: ["duitnow_qr", "fpx", "card"],
  points: 2000,
  pointsValueSen: 10000,
  voucher: null,
  ...over,
});

describe("Job tracker bill", { timeout: 15_000 }, () => {
  it("once Ready, shows the bill in order: Tier discount, then minus the Deposit", async () => {
    ready();
    bill();
    renderInApp(<JobTracker id={JOB} />);
    expect(await billRows()).toEqual([
      "Fine PolishRM 520.00",
      "Ceramic CoatingRM 530.00",
      "Gold discount (5%)−RM 52.50",
      "Total after discountRM 997.50",
      "Deposit paid−RM 100.00",
      "To payRM 897.50",
    ]);
    expect(screen.getByText("Your car is ready.")).toBeTruthy();
  });

  it("spends Points in steps of 20 and goes to the payment page for the rest", async () => {
    ready();
    bill();
    backend.on("POST /api/club/jobs/{id}/checkout", { status: 201, body: checkoutBody() });
    renderInApp(<JobTracker id={JOB} />);
    const slider = await screen.findByRole("slider", { name: "Points to use" });
    expect(slider.getAttribute("step")).toBe("20");
    expect(slider.getAttribute("max")).toBe("3460");
    fireEvent.change(slider, { target: { value: "2000" } });

    // priced by the server, not worked out here
    await screen.findByText("Points (2,000)");
    expect(await billRows()).toEqual([
      "Fine PolishRM 520.00",
      "Ceramic CoatingRM 530.00",
      "Gold discount (5%)−RM 52.50",
      "Total after discountRM 997.50",
      "Points (2,000)−RM 100.00",
      "Deposit paid−RM 100.00",
      "To payRM 797.50",
    ]);
    expect(backend.callsTo("GET /api/club/jobs/{id}/bill").at(-1)?.query.get("points")).toBe("2000");
    fireEvent.click(screen.getByRole("button", { name: /^Pay RM\s797\.50 online$/ }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/pay/${CHECKOUT}`));
    expect(backend.callsTo("POST /api/club/jobs/{id}/checkout")[0]?.body).toEqual({ points: 2000 });
  });

  it("never spends fewer than 100 Points", async () => {
    ready();
    bill();
    renderInApp(<JobTracker id={JOB} />);
    const slider = await screen.findByRole("slider", { name: "Points to use" });
    fireEvent.change(slider, { target: { value: "40" } });
    expect(await screen.findByText("Points (100)")).toBeTruthy();
  });

  it("takes one Voucher off before the Points", async () => {
    ready();
    bill({ vouchers: [voucherBody()] });
    backend.on("POST /api/club/jobs/{id}/checkout", {
      status: 201,
      body: checkoutBody({ amountSen: 87750, points: 0, pointsValueSen: 0, voucher: { id: VOUCHER, valueSen: 2000 } }),
    });
    renderInApp(<JobTracker id={JOB} />);
    const vouchers = await screen.findByRole("radiogroup", { name: "Voucher" });
    fireEvent.click(within(vouchers).getByRole("radio", { name: /RM20 off detailing/ }));
    await screen.findByText("RM20 off detailing", { selector: "th" });
    expect(await billRows()).toContain("RM20 off detailing−RM 20.00");
    expect(screen.getByRole("slider", { name: "Points to use" }).getAttribute("max")).toBe("3060");
    fireEvent.click(screen.getByRole("button", { name: /^Pay RM\s877\.50 online$/ }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/pay/${CHECKOUT}`));
    expect(backend.callsTo("POST /api/club/jobs/{id}/checkout")[0]?.body).toEqual({ voucherId: VOUCHER, points: 0 });
  });

  it("finishes without the payment page when Points cover everything", async () => {
    ready();
    bill({ spendablePoints: 20000, maxPoints: 18000, depositPaidSen: 9750, amountDueSen: 90000 });
    backend.on("POST /api/club/jobs/{id}/checkout", () => {
      bill({
        pointsSpent: 18000,
        pointsSpentValueSen: 90000,
        spendablePoints: 2000,
        maxPoints: 0,
        depositPaidSen: 9750,
        amountDueSen: 0,
      });
      return {
        status: 200,
        body: { jobId: JOB, fullyCovered: true, points: 18000, pointsValueSen: 90000, voucher: null },
      };
    });
    renderInApp(<JobTracker id={JOB} />);
    const slider = await screen.findByRole("slider", { name: "Points to use" });
    fireEvent.change(slider, { target: { value: "18000" } });
    fireEvent.click(await screen.findByRole("button", { name: "Pay with Points" }));
    expect(await screen.findByRole("heading", { name: "Paid, waiting for collection" })).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });

  it("shows a paid bill waiting for collection, with nothing left to choose", async () => {
    ready();
    bill({
      pointsSpent: 2000,
      pointsSpentValueSen: 10000,
      spendablePoints: 1460,
      maxPoints: 0,
      balancePaidSen: 79750,
      amountDueSen: 0,
    });
    renderInApp(<JobTracker id={JOB} />);
    expect(await screen.findByRole("heading", { name: "Paid, waiting for collection" })).toBeTruthy();
    expect(await billRows()).toEqual([
      "Fine PolishRM 520.00",
      "Ceramic CoatingRM 530.00",
      "Gold discount (5%)−RM 52.50",
      "Total after discountRM 997.50",
      "Points (2,000)−RM 100.00",
      "Deposit paid−RM 100.00",
      "Paid−RM 797.50",
      "To payRM 0.00",
    ]);
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.queryByRole("button", { name: /online/ })).toBeNull();
  });

  it("says Points Debt blocks spending, and still lets the bill be paid", async () => {
    ready();
    bill({ pointsDebt: true, maxPoints: 0, spendablePoints: 0 });
    renderInApp(<JobTracker id={JOB} />);
    expect(await screen.findByText("You have Points Debt, so no Points can be spent until it's repaid.")).toBeTruthy();
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.getByRole("button", { name: /^Pay RM\s897\.50 online$/ })).toBeTruthy();
  });

  it("shows the server's refusal", async () => {
    ready();
    bill();
    backend.on("POST /api/club/jobs/{id}/checkout", problemReply("points-over-bill", 422));
    renderInApp(<JobTracker id={JOB} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Pay RM\s897\.50 online$/ }));
    expect(await screen.findByText("That's more Points than the bill needs.")).toBeTruthy();
    expect(router.push).not.toHaveBeenCalled();
  });

  it("gives the day of the first step and of each step on a new day", async () => {
    backend.on("GET /api/club/jobs/{id}", {
      status: 200,
      body: clubJobBody({
        step: "qc",
        steps: [
          { step: "checked_in", at: myt("2026-12-12", "09:30") },
          { step: "in_progress", at: myt("2026-12-12", "10:00") },
          { step: "qc", at: myt("2026-12-14", "16:00") },
        ],
        readyAround: myt("2026-12-15", "18:00"),
      }),
    });
    renderInApp(<JobTracker id={JOB} />);
    const rows = within(await screen.findByRole("list", { name: "Steps" })).getAllByRole("listitem");
    expect(rows[0]!.textContent).toContain("Sat, 12 Dec 2026, 09:30");
    expect(rows[1]!.textContent).toMatch(/In progress10:00$/);
    expect(rows[2]!.textContent).toContain("Mon, 14 Dec 2026, 16:00");
    expect(screen.getByText("Ready around Tue, 15 Dec 2026, 18:00")).toBeTruthy();
  });

  it("says when the car is Collected, without a bill", async () => {
    ready({ step: "collected" });
    renderInApp(<JobTracker id={JOB} />);
    expect(await screen.findByText("Collected. Thanks for coming in!")).toBeTruthy();
    expect(backend.callsTo("GET /api/club/jobs/{id}/bill")).toHaveLength(0);
  });

  it("ends a Collected visit with what it came to, the Points earned, and the same visit again in one tap", async () => {
    ready({
      step: "collected",
      steps: [...clubJobBody().steps, { step: "collected", at: myt("2026-12-12", "21:05") }],
      serviceCodes: ["polish_fine", "ceramic_coating"],
      receipt: { paidSen: 89750, pointsEarned: 897 },
    });
    renderInApp(<JobTracker id={JOB} />);
    expect(await screen.findByText("Collected. Thanks for coming in!")).toBeTruthy();
    expect(screen.getByText(/^Collected .*21:05/)).toBeTruthy();
    expect(screen.getByText("Paid").nextElementSibling?.textContent).toMatch(/^RM\s897\.50$/);
    expect(screen.getByText("Points earned").nextElementSibling?.textContent).toBe("897");
    expect(screen.getByRole("link", { name: "Book this again" }).getAttribute("href")).toBe(
      `/book?vehicle=${clubJobBody().vehicle.id}&branch=${clubJobBody().branch.id}&services=polish_fine%2Cceramic_coating`,
    );
    expect(screen.getByRole("link", { name: "See your Points" }).getAttribute("href")).toBe("/points");
    // the Branch's numbers are for while the car is there
    expect(screen.queryByText("Questions? Ask Cheras.")).toBeNull();
  });

  it("leaves out the receipt and Points link when there's nothing to show", async () => {
    ready({ step: "collected" });
    renderInApp(<JobTracker id={JOB} />);
    expect(await screen.findByRole("link", { name: "Book this again" })).toBeTruthy();
    expect(screen.queryByText("Paid")).toBeNull();
    expect(screen.queryByRole("link", { name: "See your Points" })).toBeNull();
  });

  it("gives the Branch's phone and WhatsApp while the car is there", async () => {
    job();
    renderInApp(<JobTracker id={JOB} />);
    expect(await screen.findByText("Questions? Ask Cheras.")).toBeTruthy();
    const hrefs = screen.getAllByRole("link").map((l) => l.getAttribute("href"));
    expect(hrefs).toContain("tel:+60390001002");
    expect(hrefs.some((h) => h?.startsWith("https://wa.me/60390001002"))).toBe(true);
  });

  it("shows a skeleton while the bill loads, and a retry if it fails", async () => {
    ready();
    backend.on("GET /api/club/jobs/{id}/bill", problemReply("internal", 500));
    renderInApp(<JobTracker id={JOB} />);
    expect(await screen.findByRole("status", { name: "Loading the bill" })).toBeTruthy();
    expect(await screen.findByText("Trace ID: trace-0000")).toBeTruthy();
    bill();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("table", { name: "Your bill" })).toBeTruthy();
  });

  it("reads in Bahasa Melayu and Chinese", async () => {
    ready();
    bill();
    const { unmount } = renderInApp(<JobTracker id={JOB} />, "ms");
    expect(await screen.findByRole("table", { name: "Bil anda" })).toBeTruthy();
    expect(screen.getByText("Diskaun Gold (5%)")).toBeTruthy();
    unmount();
    renderInApp(<JobTracker id={JOB} />, "zh-CN");
    expect(await screen.findByRole("table", { name: "您的账单" })).toBeTruthy();
    expect(screen.getByText("金卡折扣 (5%)")).toBeTruthy();
  });
});
