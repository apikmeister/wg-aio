// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { JobDetailScreen } from "@/components/job-detail/job-detail-screen";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { myt } from "./support/club";
import {
  FRONT_DESK_CAN,
  HAFIZ,
  JOB,
  STAFF,
  adminJobBody,
  agreedWorkBody,
  eventBody,
  paymentBody,
  photoBody,
  staffJobBody,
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

const job = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/admin/jobs/{id}", { status: 200, body: staffJobBody(over) });
const open = async () => {
  renderInApp(<JobDetailScreen id={JOB} />);
  return screen.findByRole("heading", { level: 1, name: "Honda Civic FE" });
};
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const spaces = (text: string) => text.replace(/\s+/g, " ").trim();
const texts = (list: HTMLElement) =>
  within(list)
    .getAllByRole("listitem")
    .map((i) => i.textContent?.replace(/\s+/g, " "));

const ready = {
  step: "ready",
  steps: [...staffJobBody().steps, { step: "ready", at: myt("2026-12-12", "20:30") }],
  photos: [photoBody(0), photoBody(1, "job_after")],
};

describe("Job detail", { timeout: 20_000 }, () => {
  it("shows the Job, its steps, photos, Agreed Work, payments and who did what when", async () => {
    job({
      extensions: [{ steps: 2, to: myt("2026-12-12", "21:30"), at: myt("2026-12-12", "10:40"), by: STAFF.siewLing }],
    });
    await open();
    expect(backend.callsTo("GET /api/admin/jobs/{id}")[0]!.path).toBe(`/api/admin/jobs/${JOB}`);
    expect(screen.getByText("Job JQ7K2M9X · Cheras · Bay G2")).toBeTruthy();
    expect(screen.getByText("Ahmad Rizal")).toBeTruthy();
    expect(screen.getByText("WXY 8812")).toBeTruthy();
    expect(screen.getByText("Amir")).toBeTruthy();

    const steps = screen.getByRole("list", { name: "Steps" });
    expect(texts(steps)).toEqual([
      expect.stringContaining("Checked in"),
      expect.stringContaining("In progress"),
      expect.stringContaining("QC"),
      expect.stringContaining("Ready"),
      expect.stringContaining("Collected"),
    ]);

    const extensions = screen.getByRole("region", { name: "Extensions" });
    expect(within(extensions).getByText(/Siew Ling added 1 h to 21:30/)).toBeTruthy();

    expect(within(screen.getByRole("region", { name: "Before photos" })).getAllByRole("img")).toHaveLength(2);
    expect(within(screen.getByRole("region", { name: "Progress photos" })).getAllByRole("img")).toHaveLength(1);

    const work = screen.getByRole("region", { name: "Agreed Work" });
    expect(within(work).getByText("Version 1 · Agreed")).toBeTruthy();
    expect(within(work).getByText("Fine Polish")).toBeTruthy();
    expect(within(work).getByText("RM 1,050.00")).toBeTruthy();

    const payments = screen.getByRole("region", { name: "Payments" });
    expect(within(payments).getByText(/Deposit · DuitNow QR/)).toBeTruthy();
    expect(within(payments).getByText("RM 100.00")).toBeTruthy();

    const timeline = screen.getByRole("list", { name: "Timeline" });
    expect(texts(timeline)).toEqual([
      expect.stringContaining("Nadia checked it in"),
      expect.stringContaining("Nadia sent Agreed Work v1 to the Customer"),
      expect.stringContaining("Nadia assigned Amir"),
      expect.stringContaining("Nadia started the work"),
      expect.stringContaining("Amir added a progress photo"),
      expect.stringContaining("Amir moved it to QC"),
    ]);
    expect(texts(timeline)[0]).toContain("10:04");
  });

  it("says who agreed at the counter, and when nobody had to be asked", async () => {
    const agreed = (version: number, approval: string) =>
      eventBody("agreed_work", "10:08", STAFF.nadia, { agreedWork: { action: "agree", version, approval } });
    job({ timeline: [agreed(1, "in_person"), agreed(2, "price_down")] });
    await open();
    expect(texts(screen.getByRole("list", { name: "Timeline" }))).toEqual([
      expect.stringContaining("Ahmad Rizal agreed to Agreed Work v1 in person, recorded by Nadia"),
      expect.stringContaining("Nadia confirmed Agreed Work v2. The total didn't go up"),
    ]);
  });

  it("puts a reported Problem above QC until someone marks it as handled", async () => {
    const reported = {
      id: "0193b6c0-0000-7000-8000-000000004001",
      note: "Deep scratch on the bonnet",
      at: "2026-12-12T07:00:00.000Z",
      by: STAFF.amir,
    };
    job({ openProblems: [reported] });
    backend.on("POST /api/admin/jobs/{id}/problems/{problemId}/handled", () => {
      job();
      return { status: 200, body: { id: reported.id } };
    });
    await open();
    const problem = screen.getByRole("region", { name: "Problem reported" });
    expect(within(problem).getByText("Deep scratch on the bonnet")).toBeTruthy();
    expect(within(problem).getByText(/Reported by Amir/)).toBeTruthy();
    const qc = screen.getByRole("region", { name: "Quality check" });
    expect(problem.compareDocumentPosition(qc) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(within(problem).getByRole("button", { name: "Mark as handled" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Problem reported" })).toBeNull());
    expect(backend.callsTo("POST /api/admin/jobs/{id}/problems/{problemId}/handled").map((c) => c.path)).toEqual([
      `/api/admin/jobs/${JOB}/problems/${reported.id}/handled`,
    ]);
  });

  it("hands back a car paid above its bill, saying the rest can be refunded", async () => {
    job({ step: "ready", amountDueSen: 0, overpaidSen: 7700 });
    await open();
    expect(screen.getByText(/^RM\s77\.00 more was paid than the bill comes to/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Collect" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("lets the Branch Manager add after photos and pass QC", async () => {
    job({ photos: [photoBody(0)] });
    backend.on("POST /api/admin/uploads", {
      status: 201,
      body: {
        uploadId: "0193b6c0-0000-7000-8000-000000003001",
        url: `${backend.url}/bucket`,
        fields: { key: "quarantine/x", Policy: "p" },
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      },
    });
    backend.on("POST /bucket", { status: 204 });
    backend.on("POST /api/admin/uploads/{uploadId}/complete", { status: 201, body: {} });
    backend.on("POST /api/admin/jobs/{id}/qc", () => {
      job(ready);
      return { status: 200, body: adminJobBody({ step: "ready" }) };
    });
    await open();
    const qc = screen.getByRole("region", { name: "Quality check" });
    expect(within(qc).getByText("Add at least one after photo first.")).toBeTruthy();
    expect(within(qc).getByRole("button", { name: "Pass QC" }).hasAttribute("disabled")).toBe(true);

    job({ photos: [photoBody(0), photoBody(1, "job_after")] });
    const file = new File([new Uint8Array(200)], "after.png", { type: "image/png" });
    fireEvent.change(within(qc).getByLabelText("Add after photos"), { target: { files: [file] } });
    await waitFor(() => expect(backend.callsTo("POST /api/admin/uploads/{uploadId}/complete")).toHaveLength(1));
    expect(backend.callsTo("POST /api/admin/uploads")[0]?.body).toEqual({
      purpose: "job_after",
      ownerId: JOB,
      contentType: "image/png",
      bytes: 200,
    });
    await waitFor(() => expect(within(qc).getAllByRole("img")).toHaveLength(1));

    fireEvent.click(within(qc).getByRole("button", { name: "Pass QC" }));
    const next = await screen.findByRole("heading", { name: "Ready for Ahmad Rizal to collect." });
    await waitFor(() => expect(document.activeElement).toBe(next));
    expect(backend.callsTo("POST /api/admin/jobs/{id}/qc")[0]?.body).toEqual({ result: "pass" });
  });

  it("sends a Job back with a note, and shows it as sent back", async () => {
    job();
    backend.on("POST /api/admin/jobs/{id}/qc", () => {
      job({
        step: "in_progress",
        timeline: [
          ...staffJobBody().timeline,
          eventBody("qc_send_back", "20:20", STAFF.siewLing, { note: "Swirls on the bonnet" }),
          eventBody("step", "20:20", STAFF.siewLing, { step: "in_progress" }),
        ],
      });
      return { status: 200, body: adminJobBody({ step: "in_progress" }) };
    });
    await open();
    const qc = screen.getByRole("region", { name: "Quality check" });
    expect(within(qc).getByRole("button", { name: "Send back" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(within(qc).getByRole("textbox", { name: "What needs doing again" }), {
      target: { value: "Swirls on the bonnet" },
    });
    fireEvent.click(within(qc).getByRole("button", { name: "Send back" }));

    const back = await screen.findByRole("region", { name: "Sent back to Amir" });
    expect(within(back).getByText("Swirls on the bonnet")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/jobs/{id}/qc")[0]?.body).toEqual({
      result: "send_back",
      note: "Swirls on the bonnet",
    });
  });

  it("shows the server's refusal when it finds no after photo", async () => {
    job({ photos: [photoBody(1, "job_after")] });
    backend.on("POST /api/admin/jobs/{id}/qc", problemReply("after-photo-needed", 422));
    await open();
    fireEvent.click(button("Pass QC"));
    expect(await screen.findByText("Add an after photo before passing QC.")).toBeTruthy();
  });

  it("shows Front Desk no QC, only that it waits for a manager", async () => {
    job({ can: FRONT_DESK_CAN });
    await open();
    expect(screen.getByText("Waiting for the Branch Manager's QC.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pass QC" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Quality check" })).toBeNull();
  });

  it("says when it waits for the Customer's approval", async () => {
    job({
      step: "checked_in",
      detailer: null,
      steps: [staffJobBody().steps[0]],
      agreedWork: [agreedWorkBody({ version: 2, totalSen: 113100, awaitingCustomer: true }), agreedWorkBody()],
    });
    await open();
    expect(screen.getByText("Waiting for Ahmad Rizal to approve Agreed Work v2.")).toBeTruthy();
    const work = screen.getByRole("region", { name: "Agreed Work" });
    expect(within(work).getByText("Version 2 · Waiting for the Customer")).toBeTruthy();
    expect(within(work).getByText("Version 1 · Proposed")).toBeTruthy();
  });

  it("sends whoever checks cars in back to finish a Job still at check-in", async () => {
    job({ step: "checked_in", detailer: null, steps: [staffJobBody().steps[0]], agreedWork: [agreedWorkBody()] });
    const { unmount } = renderInApp(<JobDetailScreen id={JOB} canCheckIn />);
    expect(await screen.findByText("Still at check-in")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Finish check-in" }).getAttribute("href")).toBe(`/check-in?job=${JOB}`);
    unmount();

    renderInApp(<JobDetailScreen id={JOB} canCheckIn={false} />);
    expect(await screen.findByText("Still at check-in")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Finish check-in" })).toBeNull();
  });

  it("says no approval was needed when the price didn't go up", async () => {
    job();
    await open();
    const work = screen.getByRole("region", { name: "Agreed Work" });
    expect(within(work).getByText("No approval needed")).toBeTruthy();
    expect(within(work).queryByText("Price went down")).toBeNull();
  });

  it("assigns another Detailer while the work is in progress", async () => {
    job({ step: "in_progress" });
    backend.on("POST /api/admin/jobs/{id}/assign", () => {
      job({ step: "in_progress", detailer: STAFF.hafiz });
      return { status: 200, body: adminJobBody({ step: "in_progress", assignedDetailerId: HAFIZ }) };
    });
    await open();
    const assign = screen.getByRole("region", { name: "Detailer" });
    fireEvent.click(within(assign).getByRole("radio", { name: "Hafiz" }));
    fireEvent.click(within(assign).getByRole("button", { name: "Assign" }));
    await waitFor(() =>
      expect(backend.callsTo("POST /api/admin/jobs/{id}/assign")[0]?.body).toEqual({ detailerLoginId: HAFIZ }),
    );
    expect(await within(assign).findByText("Hafiz has it now.")).toBeTruthy();
  });

  it("extends the Bay time and says where it ends now", async () => {
    job({ step: "in_progress" });
    backend.on("POST /api/admin/jobs/{id}/extend", {
      status: 200,
      body: { jobId: JOB, end: "2026-12-12T21:30:00+08:00", moved: [], clash: null },
    });
    await open();
    const extend = screen.getByRole("form", { name: "Extend" });
    fireEvent.click(within(extend).getByRole("button", { name: "Add 30 minutes" }));
    fireEvent.click(within(extend).getByRole("button", { name: "Extend by 1 h" }));
    expect(await screen.findByText("The Bay time now ends at 21:30.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/jobs/{id}/extend")[0]?.body).toEqual({ steps: 2 });
  });

  it("holds Collect back while the server says something is still to pay", async () => {
    job({ ...ready, amountDueSen: 89750, can: FRONT_DESK_CAN });
    await open();
    expect(screen.getByRole("link", { name: "Counter checkout" }).getAttribute("href")).toBe(`/jobs/${JOB}/checkout`);
    expect(
      screen.getByText("RM 897.50 still to pay. Take payment at the counter first.", { normalizer: spaces }),
    ).toBeTruthy();
    expect(button("Collect").hasAttribute("disabled")).toBe(true);
    expect(backend.callsTo("POST /api/admin/jobs/{id}/collect")).toHaveLength(0);
  });

  it("collects once paid, and shows the server's refusal if it still says no", async () => {
    job({ ...ready, amountDueSen: 0, can: FRONT_DESK_CAN });
    backend.on("POST /api/admin/jobs/{id}/collect", problemReply("not-fully-paid", 409));
    await open();
    expect(screen.queryByText(/still to pay/)).toBeNull();
    fireEvent.click(button("Collect"));
    expect(await screen.findByText("The bill isn't fully paid yet. Take payment first.")).toBeTruthy();

    backend.on("GET /api/public/clock", { status: 200, body: { now: myt("2026-12-12", "20:50") } });
    backend.on("POST /api/admin/jobs/{id}/collect", () => {
      job({
        ...ready,
        step: "collected",
        steps: [...ready.steps, { step: "collected", at: myt("2026-12-12", "20:45") }],
        amountDueSen: 0,
        can: FRONT_DESK_CAN,
      });
      return { status: 200, body: adminJobBody({ step: "collected" }) };
    });
    fireEvent.click(button("Collect"));
    const handedBack = await screen.findByRole("region", { name: "Car handed back" });
    expect(await within(handedBack).findByText("Ahmad Rizal has the car back. Handed over at 20:45.")).toBeTruthy();
    expect(within(handedBack).getByRole("link", { name: "Back to the Board" }).getAttribute("href")).toBe("/board");
    expect(within(handedBack).getByRole("link", { name: "Check in the next car" }).getAttribute("href")).toBe(
      "/check-in",
    );
    expect(screen.queryByRole("button", { name: "Collect" })).toBeNull();
  });

  it("ticks the steps done and gives the time alone on the day, the date too on another", async () => {
    backend.on("GET /api/public/clock", { status: 200, body: { now: myt("2026-12-12", "20:30") } });
    job();
    await open();
    const steps = () => within(screen.getByRole("list", { name: "Steps" })).getAllByRole("listitem");
    await waitFor(() => expect(steps()[0]!.textContent).toBe("Checked in10:04"));
    expect(steps().map((li) => li.querySelector("svg") !== null)).toEqual([true, true, false, false, false]);
    expect(steps()[2]!.getAttribute("aria-current")).toBe("step");
  });

  it("dates the steps of a Job from another day", async () => {
    backend.on("GET /api/public/clock", { status: 200, body: { now: myt("2026-12-14", "09:00") } });
    job();
    await open();
    const first = within(screen.getByRole("list", { name: "Steps" })).getAllByRole("listitem")[0]!;
    await waitFor(() => expect(first.textContent).toMatch(/^Checked in.*12 Dec.*10:04$/));
  });

  it("says when the Agreed Work was decided", async () => {
    job({
      agreedWork: [agreedWorkBody({ status: "agreed", approval: "in_person", decidedAt: myt("2026-12-12", "10:30") })],
    });
    await open();
    const work = screen.getByRole("region", { name: "Agreed Work" });
    expect(within(work).getByText(/12 Dec 2026.*10:30/)).toBeTruthy();
  });

  it("shows only when an old Job was handed back, with nowhere to rush off to", async () => {
    backend.on("GET /api/public/clock", { status: 200, body: { now: myt("2026-12-14", "09:00") } });
    job({
      step: "collected",
      steps: [...staffJobBody().steps, { step: "collected", at: myt("2026-12-12", "20:45") }],
      amountDueSen: 0,
      can: FRONT_DESK_CAN,
    });
    await open();
    const handedBack = await screen.findByRole("region", { name: "Car handed back" });
    expect(
      await within(handedBack).findByText(/^Ahmad Rizal has the car back\. Handed over at .*12 Dec 2026/),
    ).toBeTruthy();
    expect(within(handedBack).queryByRole("link")).toBeNull();
  });

  it("lists voided payments with their reason", async () => {
    job({
      ...ready,
      payments: [
        paymentBody(),
        paymentBody({
          id: "0193b6c0-0000-7000-8000-000000001502",
          kind: "balance",
          channel: "counter",
          method: "credit_card",
          amountSen: 79750,
          status: "voided",
          voidReason: "Wrong card",
        }),
      ],
    });
    await open();
    const payments = screen.getByRole("region", { name: "Payments" });
    expect(within(payments).getByText(/Balance · Credit card/)).toBeTruthy();
    expect(within(payments).getByText("Voided: Wrong card")).toBeTruthy();
  });

  it("shows a skeleton, then the refusal for a Job it can't see", async () => {
    backend.on("GET /api/admin/jobs/{id}", problemReply("forbidden", 403));
    renderInApp(<JobDetailScreen id={JOB} />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
  });

  it("says when there's no such Job, and offers a retry when it fails", async () => {
    backend.on("GET /api/admin/jobs/{id}", problemReply("not-found", 404));
    const { unmount } = renderInApp(<JobDetailScreen id={JOB} />);
    expect(await screen.findByText("We couldn't find this Job.")).toBeTruthy();
    unmount();
    backend.on("GET /api/admin/jobs/{id}", problemReply("internal", 500));
    renderInApp(<JobDetailScreen id={JOB} />);
    expect(await screen.findByText("Trace ID: trace-0000")).toBeTruthy();
    job();
    fireEvent.click(button("Try again"));
    expect(await screen.findByRole("heading", { level: 1, name: "Honda Civic FE" })).toBeTruthy();
  });

  it("reads in Bahasa Melayu and Chinese", async () => {
    job();
    const { unmount } = renderInApp(<JobDetailScreen id={JOB} />, "ms");
    expect(await screen.findByRole("button", { name: "Lulus QC" })).toBeTruthy();
    unmount();
    renderInApp(<JobDetailScreen id={JOB} />, "zh-CN");
    expect(await screen.findByRole("button", { name: "通过质检" })).toBeTruthy();
  });
});
