// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CheckInScreen } from "@/components/check-in/check-in-screen";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { BRANCHES, CHERAS, SERVICE } from "./support/club";
import {
  AMIR,
  BOOKING_ID,
  JOB,
  QR_TOKEN,
  SCRATCH_LINE,
  TRANSFER,
  adminJobBody,
  agreedWorkBody,
  checkInJobBody,
  matchBody,
  photoBody,
} from "./support/jobs";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/check-in" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

// what the webcam sees: whatever the test puts in front of it
let inFront: string | null = null;
const camera = { getUserMedia: vi.fn() };

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  inFront = null;
  backend.on("GET /api/admin/branches", { status: 200, body: { branches: [BRANCHES.branches[0]] } });
  camera.getUserMedia.mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] });
  Object.defineProperty(navigator, "mediaDevices", { value: camera, configurable: true });
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.stubGlobal(
    "BarcodeDetector",
    class {
      detect = async () => (inFront ? [{ rawValue: inFront }] : []);
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const lookups = () => backend.callsTo("POST /api/admin/checkin/lookup").map((c) => c.body);
const found = (bookings: unknown[]) =>
  backend.on("POST /api/admin/checkin/lookup", { status: 200, body: { bookings } });

describe("finding the Booking", () => {
  it("scans the Member App QR with the webcam and shows the Booking found", async () => {
    found([matchBody()]);
    renderInApp(<CheckInScreen />);
    expect(await screen.findByRole("heading", { level: 1, name: "Check-in" })).toBeTruthy();
    await waitFor(() => expect(camera.getUserMedia).toHaveBeenCalled());
    inFront = QR_TOKEN;

    const booking = await screen.findByRole("region", { name: "Booking found" });
    expect(lookups()[0]).toEqual({ branchId: CHERAS, qrToken: QR_TOKEN });
    expect(within(booking).getByText("Ahmad Rizal")).toBeTruthy();
    expect(within(booking).getByText("+601100001001")).toBeTruthy();
    expect(within(booking).getByText(/Honda Civic FE/)).toBeTruthy();
    expect(within(booking).getByText("WXY 8812")).toBeTruthy();
    expect(within(booking).getByText(/BK7Q2M/)).toBeTruthy();
    expect(within(booking).getByText(/10:00–20:30/)).toBeTruthy();
  });

  it("says when a QR isn't one of today's Bookings, and keeps scanning", async () => {
    found([]);
    renderInApp(<CheckInScreen />);
    await waitFor(() => expect(camera.getUserMedia).toHaveBeenCalled());
    inFront = "not-a-booking";
    expect(await screen.findByText(/QR not recognised/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Booking found" })).toBeNull();
  });

  it("refuses another Branch's Booking and the actor's own, each in its own words", async () => {
    backend.on("POST /api/admin/checkin/lookup", problemReply("forbidden", 403, { refusal: "other-branch" }));
    const { unmount } = renderInApp(<CheckInScreen />);
    await waitFor(() => expect(camera.getUserMedia).toHaveBeenCalled());
    inFront = QR_TOKEN;
    expect(await screen.findByText("This Booking is at another Branch. Check it in there.")).toBeTruthy();
    unmount();

    backend.on("POST /api/admin/checkin/lookup", problemReply("forbidden", 403, { refusal: "own-customer" }));
    renderInApp(<CheckInScreen />);
    await waitFor(() => expect(camera.getUserMedia).toHaveBeenCalledTimes(2));
    inFront = `${QR_TOKEN}x`;
    expect(await screen.findByText("This is your own Booking. Ask a colleague to check it in.")).toBeTruthy();
  });

  it("falls back to search by phone or plate when the camera is blocked", async () => {
    camera.getUserMedia.mockRejectedValue(new DOMException("denied", "NotAllowedError"));
    found([matchBody()]);
    renderInApp(<CheckInScreen />);
    expect(
      await screen.findByText("The camera is blocked for this page. Search by phone or plate instead."),
    ).toBeTruthy();

    const search = screen.getByRole("textbox", { name: "Phone or plate" });
    fireEvent.change(search, { target: { value: "011-0000 1001" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByRole("region", { name: "Booking found" });
    fireEvent.click(screen.getByRole("button", { name: "Find another Booking" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Phone or plate" }), {
      target: { value: "wxy 8812" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(lookups()).toHaveLength(2));
    expect(lookups()).toEqual([
      { branchId: CHERAS, phone: "+601100001001" },
      { branchId: CHERAS, plate: "wxy 8812" },
    ]);
  });

  it("says when a search finds nothing today", async () => {
    found([]);
    renderInApp(<CheckInScreen />);
    fireEvent.change(await screen.findByRole("textbox", { name: "Phone or plate" }), { target: { value: "VAA 1" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("No confirmed Booking today for that phone or plate.")).toBeTruthy();
  });
});

describe("checking the car in", () => {
  it("records mileage, damage notes, a Size Class correction, the held transfer and the Terms tick", async () => {
    found([
      matchBody({
        source: "staff",
        termsToAccept: 2,
        heldTransfers: [{ id: TRANSFER, toCustomer: { id: TRANSFER, name: "Ahmad Rizal" } }],
      }),
    ]);
    backend.on("POST /api/admin/bookings/{id}/check-in", { status: 201, body: adminJobBody() });
    renderInApp(<CheckInScreen />);
    await waitFor(() => expect(camera.getUserMedia).toHaveBeenCalled());
    inFront = QR_TOKEN;
    await screen.findByRole("region", { name: "Booking found" });

    const submit = screen.getByRole("button", { name: "Check in" });
    expect(submit.hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Mileage (km)" }), { target: { value: "42,000" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Damage notes" }), {
      target: { value: "Scratch on the rear bumper" },
    });
    const size = screen.getByRole("radiogroup", { name: "Size Class" });
    expect((within(size).getByRole("radio", { name: "Medium" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(size).getByRole("radio", { name: "Large" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Confirm the transfer to Ahmad Rizal/ }));
    expect(submit.hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /accepted the Booking Terms \(version 2\)/ }));
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(`/check-in?job=${JOB}`));
    const [call] = backend.callsTo("POST /api/admin/bookings/{id}/check-in");
    expect(call?.path).toBe(`/api/admin/bookings/${BOOKING_ID}/check-in`);
    expect(call?.body).toEqual({
      mileageKm: 42000,
      damageNotes: "Scratch on the rear bumper",
      sizeClass: "L",
      confirmTransferId: TRANSFER,
      termsAcceptedVersion: 2,
    });
  });

  it("sends only the mileage when nothing else changed", async () => {
    found([matchBody()]);
    backend.on("POST /api/admin/bookings/{id}/check-in", { status: 201, body: adminJobBody() });
    renderInApp(<CheckInScreen />);
    fireEvent.change(await screen.findByRole("textbox", { name: "Phone or plate" }), { target: { value: "WXY 8812" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Mileage (km)" }), { target: { value: "42000" } });
    fireEvent.click(screen.getByRole("button", { name: "Check in" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(backend.callsTo("POST /api/admin/bookings/{id}/check-in")[0]?.body).toEqual({ mileageKm: 42000 });
  });
});

const jobRead = (over: Record<string, unknown> = {}, job: Record<string, unknown> = {}) =>
  backend.on("GET /api/admin/jobs/{id}/check-in", { status: 200, body: checkInJobBody(over, job) });

describe("the checked-in Job", () => {
  it("uploads before photos straight to the bucket, then shows them", async () => {
    jobRead();
    backend.on("POST /api/admin/uploads", (call) => ({
      status: 201,
      body: {
        uploadId: `0193b6c0-0000-7000-8000-00000000300${backend.callsTo("POST /api/admin/uploads").length}`,
        url: `${backend.url}/bucket`,
        fields: { key: "quarantine/x", Policy: "p" },
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        echo: call.body,
      },
    }));
    backend.on("POST /bucket", { status: 204 });
    backend.on("POST /api/admin/uploads/{uploadId}/complete", { status: 201, body: {} });
    renderInApp(<CheckInScreen job={JOB} />);

    const send = await screen.findByRole("button", { name: "Send to Customer" });
    expect(send.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("Add at least one before photo first.")).toBeTruthy();

    const files = [1, 2, 3].map((n) => new File([new Uint8Array(100 * n)], `before-${n}.png`, { type: "image/png" }));
    jobRead({ photos: [photoBody(0), photoBody(1), photoBody(2)] });
    fireEvent.change(screen.getByLabelText("Add before photos"), { target: { files } });

    await waitFor(() => expect(backend.callsTo("POST /api/admin/uploads/{uploadId}/complete")).toHaveLength(3));
    const photos = await screen.findByRole("region", { name: "Before photos" });
    await waitFor(() => expect(within(photos).getAllByRole("img")).toHaveLength(3));
    expect(backend.callsTo("POST /api/admin/uploads").map((c) => c.body)).toEqual(
      [100, 200, 300].map((bytes) => ({ purpose: "job_before", ownerId: JOB, contentType: "image/png", bytes })),
    );
    const posted = backend.callsTo("POST /bucket");
    expect(posted).toHaveLength(3);
    expect(posted[0]?.headers["content-type"]).toMatch(/^multipart\/form-data/);
    // the presigned fields first, the file last
    expect(String(posted[0]?.body)).toMatch(
      /name="key"[\s\S]*name="Policy"[\s\S]*name="file"; filename="before-1.png"/,
    );
    expect(screen.queryByText("A photo didn't upload. Try that one again.")).toBeNull();
    expect(screen.getByRole("button", { name: "Send to Customer" }).hasAttribute("disabled")).toBe(false);
  });

  it("refuses a HEIC photo before uploading it", async () => {
    jobRead();
    renderInApp(<CheckInScreen job={JOB} />);
    const input = await screen.findByLabelText("Add before photos");
    fireEvent.change(input, { target: { files: [new File(["x"], "a.heic", { type: "image/heic" })] } });
    expect(await screen.findByText("Use a JPEG, PNG or WebP photo.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/uploads")).toHaveLength(0);
  });

  it("edits the Agreed Work and shows the totals the server worked out", async () => {
    jobRead({ photos: [photoBody(0)] });
    backend.on("PUT /api/admin/jobs/{id}/agreed-work", {
      status: 200,
      body: adminJobBody({}, { totalSen: 113100, lines: [...checkInJobBody().job.agreedWork.lines, SCRATCH_LINE] }),
    });
    renderInApp(<CheckInScreen job={JOB} />);
    const editor = await screen.findByRole("region", { name: "Agreed Work" });
    expect(within(editor).getByRole("checkbox", { name: /Fine Polish/ })).toHaveProperty("checked", true);
    expect(within(editor).getByRole("checkbox", { name: /Premium Car Wash/ })).toHaveProperty("checked", false);

    fireEvent.change(within(editor).getByRole("textbox", { name: "Extra work" }), {
      target: { value: "Bumper scratch touch-up" },
    });
    fireEvent.change(within(editor).getByRole("textbox", { name: "Price (RM)" }), { target: { value: "81" } });
    fireEvent.change(within(editor).getByRole("textbox", { name: "Minutes" }), { target: { value: "30" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Add line" }));
    expect(screen.getByRole("button", { name: "Send to Customer" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(within(editor).getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(within(editor).getByText("RM 1,131.00")).toBeTruthy());
    expect(backend.callsTo("PUT /api/admin/jobs/{id}/agreed-work")[0]?.body).toEqual({
      lines: [
        { serviceId: SERVICE.finePolish },
        { serviceId: SERVICE.ceramic },
        { customDescription: "Bumper scratch touch-up", priceSen: 8100, durationMin: 30 },
      ],
    });
    expect(within(editor).getByText("RM 1,050.00")).toBeTruthy();
  });

  it("shows the server's reason when an edit breaks an Add-on rule", async () => {
    jobRead();
    backend.on("PUT /api/admin/jobs/{id}/agreed-work", problemReply("add-on-rule", 422));
    renderInApp(<CheckInScreen job={JOB} />);
    const editor = await screen.findByRole("region", { name: "Agreed Work" });
    fireEvent.click(within(editor).getByRole("checkbox", { name: /Fine Polish/ }));
    fireEvent.click(within(editor).getByRole("button", { name: "Save changes" }));
    expect(await within(editor).findByText("An Add-on needs the Service it goes with.")).toBeTruthy();
  });

  it("sends it to the Customer, then waits for their approval", async () => {
    jobRead({ photos: [photoBody(0)] });
    const waiting = { totalSen: 113100, awaitingCustomer: true };
    backend.on("POST /api/admin/jobs/{id}/agreed-work/send", { status: 200, body: adminJobBody({}, waiting) });
    renderInApp(<CheckInScreen job={JOB} />);
    const button = await screen.findByRole("button", { name: "Send to Customer" });
    jobRead({ photos: [photoBody(0)] }, { agreedWork: agreedWorkBody(waiting) });
    fireEvent.click(button);

    expect(await screen.findByText("Waiting for Ahmad Rizal to approve on their phone.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/jobs/{id}/agreed-work/send")[0]?.body).toEqual({
      mode: "send_to_customer",
    });
    expect(screen.getByRole("button", { name: "Confirmed in person" })).toBeTruthy();
  });

  it("records a yes given in person", async () => {
    jobRead({ photos: [photoBody(0)] });
    backend.on("POST /api/admin/jobs/{id}/agreed-work/send", {
      status: 200,
      body: adminJobBody({}, { status: "agreed", approval: "in_person" }),
    });
    renderInApp(<CheckInScreen job={JOB} />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirmed in person" }));
    await waitFor(() =>
      expect(backend.callsTo("POST /api/admin/jobs/{id}/agreed-work/send")[0]?.body).toEqual({
        mode: "confirmed_in_person",
      }),
    );
  });

  it("after a decline, offers the booked work or a cancel with the Deposit refunded", async () => {
    jobRead({ photos: [photoBody(0)] }, adminJobBody({}, { status: "declined" }));
    backend.on("POST /api/admin/jobs/{id}/cancel", {
      status: 200,
      body: adminJobBody({ step: "cancelled" }, { status: "declined" }),
    });
    renderInApp(<CheckInScreen job={JOB} />);
    expect(await screen.findByText("Ahmad Rizal declined the change.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Do the booked work" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel and refund the Deposit" }));
    await waitFor(() =>
      expect(backend.callsTo("POST /api/admin/jobs/{id}/cancel")[0]?.body).toEqual({ reason: "agreed_work_declined" }),
    );
  });

  it("assigns the Detailer once the work is agreed", async () => {
    jobRead({ photos: [photoBody(0)] }, adminJobBody({}, { status: "agreed", approval: "in_app" }));
    backend.on("POST /api/admin/jobs/{id}/assign", {
      status: 200,
      body: adminJobBody({ step: "in_progress", assignedDetailerId: AMIR }, { status: "agreed" }),
    });
    renderInApp(<CheckInScreen job={JOB} />);
    expect(await screen.findByText("Ahmad Rizal agreed in the app.")).toBeTruthy();
    jobRead({}, adminJobBody({ step: "in_progress", assignedDetailerId: AMIR }, { status: "agreed" }));
    fireEvent.click(screen.getByRole("radio", { name: "Amir" }));
    fireEvent.click(screen.getByRole("button", { name: "Assign" }));

    expect(await screen.findByText("In progress with Amir.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/jobs/{id}/assign")[0]?.body).toEqual({ detailerLoginId: AMIR });
    expect(screen.getByRole("link", { name: "Check in the next car" }).getAttribute("href")).toBe("/check-in");
  });

  it("says when the Job is outside the actor's Branch", async () => {
    backend.on("GET /api/admin/jobs/{id}/check-in", problemReply("forbidden", 403));
    renderInApp(<CheckInScreen job={JOB} />);
    expect(await screen.findByText("You don't have access to this.")).toBeTruthy();
  });
});
