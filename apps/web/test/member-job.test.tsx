// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AgreedWorkApproval } from "@/components/club/jobs/agreed-work-approval";
import { JobTracker } from "@/components/club/jobs/job-tracker";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { JOB, PHOTO, clubAgreedWorkBody, clubJobBody, photoBody } from "./support/jobs";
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
    expect(await screen.findByRole("heading", { level: 1, name: "Your Agreed Work changed" })).toBeTruthy();

    const why = screen.getByRole("region", { name: "Why" });
    expect(within(why).getByText("Scratch on the rear bumper")).toBeTruthy();
    const changes = screen.getByRole("region", { name: "What changed" });
    const added = within(changes).getByRole("listitem", { name: /Bumper scratch touch-up/ });
    expect(within(added).getByText("Added")).toBeTruthy();
    expect(within(added).getByText("RM 81.00")).toBeTruthy();
    expect(within(changes).getByRole("listitem", { name: /Fine Polish/ })).toBeTruthy();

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
    expect(screen.getByText("Pengilatan Halus")).toBeTruthy();
    unmount();
    renderInApp(<AgreedWorkApproval id={JOB} />, "zh-CN");
    expect(await screen.findByRole("button", { name: "同意" })).toBeTruthy();
    expect(screen.getByText("精细抛光")).toBeTruthy();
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
