// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MyJobsScreen } from "@/components/my-jobs/my-jobs-screen";
import { OneStepView } from "@/components/my-jobs/one-step-view";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { JOB, PHOTO, detailerJobBody, photoLinkBody } from "./support/jobs";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { Call, FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/my-jobs" }));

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
  backend.on("GET /api/admin/photos/{photoId}/link", (call) => ({
    status: 200,
    body: photoLinkBody(call.path.split("/")[4]!),
  }));
});

const OTHER_JOB = "0193b6c0-0000-7000-8000-000000002001";
const PROGRESS_PHOTO = "0193b6c0-0000-7000-8000-000000003101";
const PROBLEM_PHOTO = "0193b6c0-0000-7000-8000-000000003102";

// a Detailer never sees how to reach the Customer, their Points or their past visits
function showsNothingPrivate() {
  const text = document.body.textContent ?? "";
  expect(text).not.toMatch(/\+?60\s?1\d|011-0000/);
  expect(text).not.toMatch(/points|history|timeline/i);
}

const myJob = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/admin/my-jobs/{id}", { status: 200, body: detailerJobBody(over) });

// the bucket and the two upload calls around it, each upload recorded as the given photo
function acceptsUploads(photoIds: string[]) {
  backend.on("POST /api/admin/uploads", () => ({
    status: 201,
    body: {
      uploadId: `0193b6c0-0000-7000-8000-00000000400${backend.callsTo("POST /api/admin/uploads").length}`,
      url: `${backend.url}/bucket`,
      fields: { key: "quarantine/x", Policy: "p" },
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    },
  }));
  backend.on("POST /bucket", { status: 204 });
  backend.on("POST /api/admin/uploads/{uploadId}/complete", () => {
    const n = backend.callsTo("POST /api/admin/uploads/{uploadId}/complete").length - 1;
    const purpose = (backend.callsTo("POST /api/admin/uploads")[n]?.body as { purpose: string }).purpose;
    return { status: 201, body: { id: photoIds[n], purpose, ownerId: JOB, width: 96, height: 64 } };
  });
}

const png = (name: string) => new File([new Uint8Array(120)], name, { type: "image/png" });

// skips the wait for an Undo
const leavePage = () => fireEvent(window, new Event("pagehide"));

describe("My Jobs", () => {
  it("lists today's Jobs, each opening its one-step view with a full page load", async () => {
    backend.on("GET /api/admin/my-jobs", {
      status: 200,
      body: {
        jobs: [
          detailerJobBody(),
          detailerJobBody({
            id: OTHER_JOB,
            code: "JM4X8Q2R",
            step: "qc",
            bay: { id: "0193b6c0-0000-7000-8000-000000001302", code: "G3" },
            customer: { firstName: "Siti" },
            vehicle: { make: "Perodua", model: "Axia", colour: null, plate: "VBN 4410" },
          }),
        ],
      },
    });
    renderInApp(<MyJobsScreen />);

    expect(screen.getByRole("heading", { level: 1, name: "My Jobs" })).toBeTruthy();
    const civic = await screen.findByRole("link", { name: /Honda Civic FE/ });
    expect(civic.getAttribute("href")).toBe(`/my-jobs/${JOB}`);
    // a plain link: the one-step view needs its own page load for the camera
    expect(fireEvent.click(civic)).toBe(true);
    expect(router.push).not.toHaveBeenCalled();
    expect(within(civic).getByText("WXY 8812")).toBeTruthy();
    expect(within(civic).getByText("Ahmad")).toBeTruthy();
    expect(within(civic).getByText(/G2/)).toBeTruthy();
    expect(within(civic).getByText(/10:00–20:30/)).toBeTruthy();
    expect(within(civic).getByText("In Progress")).toBeTruthy();

    const axia = screen.getByRole("link", { name: /Perodua Axia/ });
    expect(axia.getAttribute("href")).toBe(`/my-jobs/${OTHER_JOB}`);
    expect(within(axia).getByText("QC")).toBeTruthy();
    showsNothingPrivate();
  });

  it("says when there are no Jobs today", async () => {
    backend.on("GET /api/admin/my-jobs", { status: 200, body: { jobs: [] } });
    renderInApp(<MyJobsScreen />);
    expect(await screen.findByRole("heading", { name: "No Jobs today" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "See what's booked in on the board" }).getAttribute("href")).toBe("/board");
  });

  it("shows a skeleton while loading", async () => {
    let answer: () => void = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    backend.on("GET /api/admin/my-jobs", async () => {
      await held;
      return { status: 200, body: { jobs: [] } };
    });
    renderInApp(<MyJobsScreen />);
    expect(await screen.findByRole("status", { name: "Loading" })).toBeTruthy();
    answer();
    await screen.findByRole("heading", { name: "No Jobs today" });
  });

  it("shows the problem with a retry and its trace ID", async () => {
    backend.on("GET /api/admin/my-jobs", problemReply("internal", 500));
    renderInApp(<MyJobsScreen />);
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Something went wrong on our side.")).toBeTruthy();
    expect(within(alert).getByText("Trace ID: trace-0000")).toBeTruthy();

    backend.on("GET /api/admin/my-jobs", { status: 200, body: { jobs: [] } });
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "No Jobs today" })).toBeTruthy();
  });
});

describe("the one-step view", () => {
  it("shows the step big, the dots, and only what the Detailer needs", async () => {
    myJob();
    renderInApp(<OneStepView id={JOB} />);

    expect(await screen.findByRole("heading", { level: 1, name: "WXY 8812" })).toBeTruthy();
    const dots = screen.getByRole("list", { name: "Steps" });
    expect(
      within(dots)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Check-in", "Agreed Work", "In Progress", "QC", "Ready", "Collected"]);
    expect(dots.querySelector("[aria-current=step]")?.textContent).toBe("In Progress");
    expect(screen.getByText("Step 3 of 6")).toBeTruthy();
    expect(screen.getByText("Bay G2")).toBeTruthy();

    expect(screen.getByText("Ahmad")).toBeTruthy();
    expect(screen.getByText("Honda Civic FE · White")).toBeTruthy();
    expect(screen.getByText("WXY 8812")).toBeTruthy();
    const work = screen.getByRole("region", { name: "Agreed Work" });
    for (const name of ["Fine Polish", "Ceramic Coating", "Bumper scratch touch-up"]) {
      expect(within(work).getByText(name)).toBeTruthy();
    }
    expect(screen.getByText("Scratch on the rear bumper")).toBeTruthy();

    const before = screen.getByRole("region", { name: "Before photos" });
    await waitFor(() => expect(within(before).getAllByRole("img")).toHaveLength(2));
    expect(within(before).getAllByRole("img")[0]?.getAttribute("src")).toBe(photoLinkBody(PHOTO[0]).url);

    expect(screen.getByRole("button", { name: "Send to QC" })).toBeTruthy();
    expect(screen.getByLabelText("Photo")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Problem" })).toBeTruthy();
    showsNothingPrivate();
  });

  it("moves the Job on to QC and then waits for it", async () => {
    myJob();
    backend.on("POST /api/admin/jobs/{id}/advance", () => {
      myJob({ step: "qc" });
      return {
        status: 200,
        body: { id: JOB, step: "qc", start: "2026-12-12T02:00:00.000Z", end: "2026-12-12T03:00:00.000Z" },
      };
    });
    renderInApp(<OneStepView id={JOB} />);

    fireEvent.click(await screen.findByRole("button", { name: "Send to QC" }));
    leavePage();
    const waiting = await screen.findByRole("heading", { name: "Waiting for QC" });
    await waitFor(() => expect(document.activeElement).toBe(waiting));
    expect(screen.queryByRole("button", { name: "Send to QC" })).toBeNull();
    expect(backend.callsTo("POST /api/admin/jobs/{id}/advance").map((c) => c.path)).toEqual([
      `/api/admin/jobs/${JOB}/advance`,
    ]);
    const dots = screen.getByRole("list", { name: "Steps" });
    expect(dots.querySelector("[aria-current=step]")?.textContent).toBe("QC");
  });

  it("waits a few seconds before sending, so a tap can be undone", async () => {
    myJob();
    backend.on("POST /api/admin/jobs/{id}/advance", problemReply("job-changed", 409));
    const { unmount } = renderInApp(<OneStepView id={JOB} />);
    fireEvent.click(await screen.findByRole("button", { name: "Send to QC" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByRole("button", { name: "Send to QC" })).toBeTruthy();
    leavePage();
    unmount();
    expect(backend.callsTo("POST /api/admin/jobs/{id}/advance")).toHaveLength(0);
  });

  it("sends it when the wait is over, or when they move to another screen", async () => {
    myJob();
    backend.on("POST /api/admin/jobs/{id}/advance", problemReply("job-changed", 409));
    const { unmount } = renderInApp(<OneStepView id={JOB} />);
    const sent = () => backend.callsTo("POST /api/admin/jobs/{id}/advance").length;
    fireEvent.click(await screen.findByRole("button", { name: "Send to QC" }));
    expect(sent()).toBe(0);
    await waitFor(() => expect(sent()).toBe(1), { timeout: 7000 });

    fireEvent.click(await screen.findByRole("button", { name: "Send to QC" }));
    unmount();
    await waitFor(() => expect(sent()).toBe(2));
  }, 15_000);

  it("sends one advance for a double tap", async () => {
    myJob();
    let answer: () => void = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    backend.on("POST /api/admin/jobs/{id}/advance", async () => {
      await held;
      myJob({ step: "qc" });
      return {
        status: 200,
        body: { id: JOB, step: "qc", start: "2026-12-12T02:00:00.000Z", end: "2026-12-12T03:00:00.000Z" },
      };
    });
    renderInApp(<OneStepView id={JOB} />);

    const next = await screen.findByRole("button", { name: "Send to QC" });
    fireEvent.click(next);
    fireEvent.click(next);
    leavePage();
    await waitFor(() => expect(backend.callsTo("POST /api/admin/jobs/{id}/advance")).toHaveLength(1));
    fireEvent.click(next);
    answer();
    await screen.findByRole("heading", { name: "Waiting for QC" });
    expect(backend.callsTo("POST /api/admin/jobs/{id}/advance")).toHaveLength(1);
  });

  // what each step shows, and whether Photo and Problem are offered; the server refuses anything else
  it.each([
    { step: "checked_in", stage: "check_in", big: "Check-in", panel: "Not started yet", open: true },
    { step: "checked_in", stage: "agreed_work", big: "Agreed Work", panel: "Not started yet", open: true },
    { step: "qc", stage: "qc", big: "QC", panel: "Waiting for QC", open: true },
    { step: "ready", stage: "ready", big: "Ready", panel: "QC passed", open: true },
    { step: "collected", stage: "collected", big: "Collected", panel: "Collected", open: false },
    { step: "cancelled", stage: "cancelled", big: "Cancelled", panel: "This Job was cancelled.", open: false },
  ])("shows $stage from the server's step", async ({ step, stage, big, panel, open }) => {
    myJob({ step, stage });
    renderInApp(<OneStepView id={JOB} />);
    expect(await screen.findByRole("heading", { level: 2, name: panel })).toBeTruthy();
    const current = screen.getByRole("list", { name: "Steps" }).querySelector("[aria-current=step]");
    expect(current?.textContent ?? "Cancelled").toBe(big);
    expect(screen.queryByRole("button", { name: "Send to QC" })).toBeNull();
    expect(!!screen.queryByLabelText("Photo")).toBe(open);
    expect(!!screen.queryByRole("button", { name: "Problem" })).toBe(open);
  });

  it("keeps itself up to date every few seconds, whatever the step", async () => {
    myJob();
    renderInApp(<OneStepView id={JOB} />);
    await screen.findByRole("heading", { level: 1, name: "WXY 8812" });
    // the Branch Manager passes QC on the laptop
    myJob({ step: "ready" });
    expect(await screen.findByRole("heading", { name: "QC passed" }, { timeout: 6_000 })).toBeTruthy();
  });

  it("shows a skeleton while loading", async () => {
    let answer: () => void = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    backend.on("GET /api/admin/my-jobs/{id}", async () => {
      await held;
      return { status: 200, body: detailerJobBody() };
    });
    renderInApp(<OneStepView id={JOB} />);
    expect(await screen.findByRole("status", { name: "Loading" })).toBeTruthy();
    answer();
    await screen.findByRole("heading", { level: 1, name: "WXY 8812" });
  });

  it("shows the problem with a retry and its trace ID", async () => {
    backend.on("GET /api/admin/my-jobs/{id}", problemReply("internal", 500));
    renderInApp(<OneStepView id={JOB} />);
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Something went wrong on our side.")).toBeTruthy();
    expect(within(alert).getByText("Trace ID: trace-0000")).toBeTruthy();
    myJob();
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { level: 1, name: "WXY 8812" })).toBeTruthy();
  });

  it("says when there's no such Job", async () => {
    backend.on("GET /api/admin/my-jobs/{id}", problemReply("not-found", 404));
    renderInApp(<OneStepView id={JOB} />);
    expect(await screen.findByRole("heading", { name: "We couldn't find this Job." })).toBeTruthy();
    expect(screen.getByRole("link", { name: /All my Jobs/ }).getAttribute("href")).toBe("/my-jobs");
  });

  it("takes a progress photo straight to the bucket, then shows it", async () => {
    myJob();
    acceptsUploads([PROGRESS_PHOTO]);
    renderInApp(<OneStepView id={JOB} />);

    const photo = await screen.findByLabelText("Photo");
    // on a phone this opens the back camera
    expect(photo.getAttribute("capture")).toBe("environment");
    myJob({ photos: [...detailerJobBody().photos, { id: PROGRESS_PHOTO, purpose: "job_progress" }] });
    fireEvent.change(photo, { target: { files: [png("progress.png")] } });
    expect(await screen.findByText("1 photo added")).toBeTruthy();

    const progress = await screen.findByRole("region", { name: "Progress photos" });
    await waitFor(() => expect(within(progress).getAllByRole("img")).toHaveLength(1));
    expect(backend.callsTo("POST /api/admin/uploads").map((c) => c.body)).toEqual([
      { purpose: "job_progress", ownerId: JOB, contentType: "image/png", bytes: 120 },
    ]);
    expect(String(backend.callsTo("POST /bucket")[0]?.body)).toMatch(/name="file"; filename="progress.png"/);
  });

  it("refuses a HEIC photo before uploading it", async () => {
    myJob();
    renderInApp(<OneStepView id={JOB} />);
    const photo = await screen.findByLabelText("Photo");
    fireEvent.change(photo, { target: { files: [new File(["x"], "a.heic", { type: "image/heic" })] } });
    expect(await screen.findByText("Use a JPEG, PNG or WebP photo.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/uploads")).toHaveLength(0);
  });

  it("reports a Problem with a photo", async () => {
    myJob();
    acceptsUploads([PROBLEM_PHOTO]);
    backend.on("POST /api/admin/jobs/{id}/problems", (call: Call) => ({
      status: 201,
      body: { id: "0193b6c0-0000-7000-8000-000000005001", ...(call.body as object), at: "2026-12-12T03:00:00Z" },
    }));
    renderInApp(<OneStepView id={JOB} />);

    fireEvent.click(await screen.findByRole("button", { name: "Problem" }));
    const form = screen.getByRole("form", { name: "Report a Problem" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Add details (optional)" }), {
      target: { value: "Deep scratch under the clear coat" },
    });
    fireEvent.change(within(form).getByLabelText("Add photos"), { target: { files: [png("problem.png")] } });
    expect(await within(form).findByText("1 photo added")).toBeTruthy();
    await waitFor(() =>
      expect(within(form).getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(false),
    );
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Problem sent. Front Desk and the Branch Manager have been told.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/uploads")[0]?.body).toMatchObject({ purpose: "job_problem" });
    expect(backend.callsTo("POST /api/admin/jobs/{id}/problems")[0]?.body).toEqual({
      note: "Deep scratch under the clear coat",
      photoIds: [PROBLEM_PHOTO],
    });
    expect(screen.queryByRole("form", { name: "Report a Problem" })).toBeNull();
  });

  it("sends every Problem photo added and shows the server's refusal", async () => {
    myJob();
    const ids = Array.from({ length: 7 }, (_, n) => `0193b6c0-0000-7000-8000-00000000320${n}`);
    acceptsUploads(ids);
    backend.on("POST /api/admin/jobs/{id}/problems", problemReply("validation", 400));
    renderInApp(<OneStepView id={JOB} />);

    fireEvent.click(await screen.findByRole("button", { name: "Problem" }));
    const form = screen.getByRole("form", { name: "Report a Problem" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Add details (optional)" }), {
      target: { value: "Paint lifting all along the door" },
    });
    const add = within(form).getByLabelText("Add photos");
    fireEvent.change(add, { target: { files: ids.slice(0, 4).map((_, n) => png(`p${n}.png`)) } });
    expect(await within(form).findByText("4 photos added")).toBeTruthy();
    fireEvent.change(add, { target: { files: ids.slice(4).map((_, n) => png(`q${n}.png`)) } });
    expect(await within(form).findByText("7 photos added")).toBeTruthy();
    await waitFor(() =>
      expect(within(form).getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(false),
    );
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));

    expect(
      await within(form).findByText(
        "That report wasn't accepted. Check the note isn't too long and there aren't too many photos.",
      ),
    ).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/jobs/{id}/problems")[0]?.body).toEqual({
      note: "Paint lifting all along the door",
      photoIds: ids,
    });
  });

  it("reports a Problem without photos", async () => {
    myJob();
    backend.on("POST /api/admin/jobs/{id}/problems", { status: 201, body: {} });
    renderInApp(<OneStepView id={JOB} />);
    fireEvent.click(await screen.findByRole("button", { name: "Problem" }));
    const form = screen.getByRole("form", { name: "Report a Problem" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Add details (optional)" }), {
      target: { value: "Out of pads" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));
    await screen.findByText("Problem sent. Front Desk and the Branch Manager have been told.");
    expect(backend.callsTo("POST /api/admin/jobs/{id}/problems")[0]?.body).toEqual({ note: "Out of pads" });
  });

  it("reports a Problem with one tap, or with only a photo", async () => {
    myJob();
    acceptsUploads([PROBLEM_PHOTO]);
    backend.on("POST /api/admin/jobs/{id}/problems", { status: 201, body: {} });
    renderInApp(<OneStepView id={JOB} />);
    fireEvent.click(await screen.findByRole("button", { name: "Problem" }));
    let form = screen.getByRole("form", { name: "Report a Problem" });
    const send = () => within(form).getByRole("button", { name: "Send" });
    expect(send().hasAttribute("disabled")).toBe(true);
    fireEvent.click(within(form).getByRole("button", { name: "Out of supplies" }));
    fireEvent.click(send());
    await screen.findByText("Problem sent. Front Desk and the Branch Manager have been told.");

    fireEvent.click(screen.getByRole("button", { name: "Problem" }));
    form = screen.getByRole("form", { name: "Report a Problem" });
    fireEvent.change(within(form).getByLabelText("Add photos"), { target: { files: [png("problem.png")] } });
    expect(await within(form).findByText("1 photo added")).toBeTruthy();
    await waitFor(() =>
      expect(within(form).getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(false),
    );
    fireEvent.click(send());
    await waitFor(() => expect(backend.callsTo("POST /api/admin/jobs/{id}/problems")).toHaveLength(2));
    expect(backend.callsTo("POST /api/admin/jobs/{id}/problems").map((c) => c.body)).toEqual([
      { note: "Out of supplies" },
      { photoIds: [PROBLEM_PHOTO] },
    ]);
  });

  it("shows the server's problem when the step can't move", async () => {
    myJob();
    backend.on("POST /api/admin/jobs/{id}/advance", problemReply("job-changed", 409));
    const { unmount } = renderInApp(<OneStepView id={JOB} />);
    fireEvent.click(await screen.findByRole("button", { name: "Send to QC" }));
    leavePage();
    expect(await screen.findByText("Someone moved this Job just now. Check where it is and try again.")).toBeTruthy();
    expect(screen.queryByText("Trace ID: trace-0000")).toBeNull();
    unmount();

    backend.on("POST /api/admin/jobs/{id}/advance", problemReply("forbidden", 403));
    renderInApp(<OneStepView id={JOB} />);
    fireEvent.click(await screen.findByRole("button", { name: "Send to QC" }));
    leavePage();
    expect(await screen.findByText("You can't do that here.")).toBeTruthy();
  });

  it("says when the Job isn't one of the Detailer's", async () => {
    backend.on("GET /api/admin/my-jobs/{id}", problemReply("forbidden", 403));
    renderInApp(<OneStepView id={JOB} />);
    expect(await screen.findByRole("heading", { name: "This Job isn't assigned to you." })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send to QC" })).toBeNull();
  });

  it("speaks the Detailer's language", async () => {
    myJob();
    renderInApp(<OneStepView id={JOB} />, "ms");
    expect(await screen.findByRole("heading", { name: "Kerja Dipersetujui" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hantar ke QC" })).toBeTruthy();
  });
});
