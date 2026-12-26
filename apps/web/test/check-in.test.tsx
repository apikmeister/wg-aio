// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "@/components/admin/sidebar";
import { CheckInScreen } from "@/components/check-in/check-in-screen";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { BRANCHES, CHERAS, CLOCK, KOTA_DAMANSARA, SERVICE } from "./support/club";
import {
  AHMAD,
  AMIR,
  BOOKED_LINES,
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
import { ARRIVALS } from "./support/arrivals";
import { adminDetailBody } from "./support/bookings";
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
const currentStep = () =>
  within(screen.getByRole("list", { name: "Check-in steps" }))
    .getAllByRole("listitem")
    .find((li) => li.getAttribute("aria-current") === "step")?.textContent;

describe("getting to Check-in", () => {
  // the page keeps the camera policy it first loaded with, so the link can't be a client-side visit
  it("opens Check-in from the sidebar with a full page load", () => {
    const nextRouter = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(async () => {}) };
    renderInApp(
      <RouterContext.Provider value={nextRouter as never}>
        <Sidebar role="front_desk" />
      </RouterContext.Provider>,
    );
    const checkIn = screen.getByRole("link", { name: "Check-in" });
    expect(checkIn.getAttribute("href")).toBe("/check-in");
    expect(fireEvent.click(checkIn)).toBe(true);
    expect(nextRouter.push).not.toHaveBeenCalled();
    // the other links stay client-side
    expect(fireEvent.click(screen.getByRole("link", { name: "Board" }))).toBe(false);
    expect(nextRouter.push).toHaveBeenCalledWith("/board", expect.anything());
  });
});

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
    expect(within(booking).getByText("011-0000 1001")).toBeTruthy();
    expect(within(booking).getByText(/Honda Civic FE/)).toBeTruthy();
    expect(within(booking).getByText("WXY 8812")).toBeTruthy();
    expect(within(booking).getByText(/BK7Q2M/)).toBeTruthy();
    expect(within(booking).getByText(/10:00–20:30/)).toBeTruthy();
    // where to drive it
    expect(within(booking).getByText("G2")).toBeTruthy();
    // what it's in for, so the desk can say it back to the Customer
    expect(within(booking).getByText("Fine Polish and Ceramic Coating · RM 1,050.00")).toBeTruthy();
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
    // no empty scan column
    expect(screen.queryByRole("heading", { name: "Scan the QR" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Find the Booking" })).toBeTruthy();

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

  it("shows a skeleton while the Branches load, and a retry when they fail", async () => {
    backend.on("GET /api/admin/branches", problemReply("internal", 500));
    renderInApp(<CheckInScreen />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByText("Trace ID: trace-0000")).toBeTruthy();
    backend.on("GET /api/admin/branches", { status: 200, body: { branches: [BRANCHES.branches[0]] } });
    fireEvent.click(retry);
    expect(await screen.findByRole("textbox", { name: "Phone or plate" })).toBeTruthy();
  });

  it("reads in Bahasa Melayu and Chinese", async () => {
    const { unmount } = renderInApp(<CheckInScreen />, "ms");
    expect(await screen.findByRole("heading", { level: 1, name: "Daftar masuk" })).toBeTruthy();
    expect(await screen.findByRole("textbox", { name: "Telefon atau nombor plat" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cari" })).toBeTruthy();
    unmount();
    renderInApp(<CheckInScreen />, "zh-CN");
    expect(await screen.findByRole("heading", { level: 1, name: "登记" })).toBeTruthy();
    expect(await screen.findByRole("textbox", { name: "电话或车牌" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "搜索" })).toBeTruthy();
  });

  it("says when a search finds nothing today", async () => {
    found([]);
    renderInApp(<CheckInScreen />);
    fireEvent.change(await screen.findByRole("textbox", { name: "Phone or plate" }), { target: { value: "VAA 1" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("No confirmed Booking today for that phone or plate.")).toBeTruthy();
    // somewhere to go next, rather than a dead end
    expect(screen.getByRole("link", { name: "Register a Walk-in" }).getAttribute("href")).toBe("/walk-ins");
    expect(screen.getByRole("link", { name: "Look up the Customer" }).getAttribute("href")).toBe("/customers?q=VAA+1");
  });
});

describe("arriving today", () => {
  it("lists today's confirmed Bookings not yet checked in, and picking one looks it up", async () => {
    backend.on("GET /api/public/clock", { status: 200, body: CLOCK });
    backend.on("GET /api/admin/board", { status: 200, body: ARRIVALS });
    found([matchBody()]);
    renderInApp(<CheckInScreen />);

    const arriving = await screen.findByRole("list", { name: "Arriving today" });
    // time, plate, car, then who and what for
    expect(
      within(arriving)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      "10:00WXY 8812Honda Civic FEAhmad Rizal · Premium Car Wash",
      "11:30VBN 2201Perodua MyviLim Wei · Premium Car Wash",
      "15:00Toyota ViosTan Mei Ling · Premium Car Wash",
    ]);
    expect(backend.callsTo("GET /api/admin/board")[0]?.query.toString()).toBe(`branchId=${CHERAS}&date=2026-12-12`);

    fireEvent.click(within(arriving).getByRole("button", { name: /WXY 8812/ }));
    await screen.findByRole("region", { name: "Booking found" });
    expect(lookups()).toEqual([{ branchId: CHERAS, plate: "WXY 8812" }]);
  });

  it("looks up a car with no plate by its Customer's phone, from the Booking", async () => {
    const VIOS = ARRIVALS.bays[0]!.items[2]!.id;
    backend.on("GET /api/public/clock", { status: 200, body: CLOCK });
    backend.on("GET /api/admin/board", { status: 200, body: ARRIVALS });
    backend.on("GET /api/admin/bookings/{id}", {
      status: 200,
      body: adminDetailBody({ id: VIOS, customer: { id: AHMAD, name: "Tan Mei Ling", phone: "+601100001007" } }),
    });
    found([
      matchBody({ id: BOOKING_ID, code: "BK1111" }),
      matchBody({
        id: VIOS,
        code: "BK7V10",
        customer: { id: AHMAD, name: "Tan Mei Ling", phone: "+601100001007" },
        vehicle: { id: AHMAD, plate: null, make: "Toyota", model: "Vios", sizeClass: "M" },
      }),
    ]);
    renderInApp(<CheckInScreen />);

    const arriving = await screen.findByRole("list", { name: "Arriving today" });
    fireEvent.click(within(arriving).getByRole("button", { name: /Toyota Vios/ }));
    const booking = await screen.findByRole("region", { name: "Booking found" });
    expect(within(booking).getByText("Tan Mei Ling")).toBeTruthy();
    expect(within(booking).getByText(/BK7V10/)).toBeTruthy();
    expect(backend.callsTo("GET /api/admin/bookings/{id}")[0]?.path).toBe(`/api/admin/bookings/${VIOS}`);
    expect(lookups()).toEqual([{ branchId: CHERAS, phone: "+601100001007" }]);
  });
});

describe("arriving with the car already named", () => {
  it("looks up the plate from the address as the page opens", async () => {
    found([matchBody()]);
    renderInApp(<CheckInScreen plate="WXY 8812" />);

    const booking = await screen.findByRole("region", { name: "Booking found" });
    expect(within(booking).getByText("Ahmad Rizal")).toBeTruthy();
    expect(lookups()).toEqual([{ branchId: CHERAS, plate: "WXY 8812" }]);
    // straight on to the mileage
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Mileage (km)" }));
  });

  it("looks up a phone the same way, at the Branch the board was showing", async () => {
    backend.on("GET /api/admin/branches", { status: 200, body: BRANCHES });
    found([]);
    renderInApp(<CheckInScreen phone="011-0000 1001" branch={KOTA_DAMANSARA} />);

    expect(await screen.findByText("No confirmed Booking today for that phone or plate.")).toBeTruthy();
    expect(lookups()).toEqual([{ branchId: KOTA_DAMANSARA, phone: "+601100001001" }]);
    expect(screen.getByRole("radio", { name: "Kota Damansara" })).toHaveProperty("checked", true);
    expect(screen.getByRole("textbox", { name: "Phone or plate" })).toHaveProperty("value", "011-0000 1001");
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
    expect(screen.getByText("Type the mileage to check in.")).toBeTruthy();
    expect(screen.getByText("Tick the Booking Terms to check in.")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Mileage (km)" }), { target: { value: "42000" } });
    expect(screen.queryByText("Type the mileage to check in.")).toBeNull();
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

  it("takes whole kilometres only, and says so rather than guessing", async () => {
    found([matchBody()]);
    renderInApp(<CheckInScreen />);
    fireEvent.change(await screen.findByRole("textbox", { name: "Phone or plate" }), { target: { value: "WXY 8812" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    const mileage = await screen.findByRole("textbox", { name: "Mileage (km)" });
    await waitFor(() => expect(document.activeElement).toBe(mileage));
    const submit = screen.getByRole("button", { name: "Check in" });
    fireEvent.change(mileage, { target: { value: "48210.5" } });
    expect(await screen.findByText("Whole kilometres only, like 48210 or 48,210.")).toBeTruthy();
    expect(submit.hasAttribute("disabled")).toBe(true);
    fireEvent.change(mileage, { target: { value: "48210" } });
    await waitFor(() => expect(screen.queryByText("Whole kilometres only, like 48210 or 48,210.")).toBeNull());
    expect(submit.hasAttribute("disabled")).toBe(false);
  });

  it("sends only the mileage when nothing else changed", async () => {
    found([matchBody()]);
    backend.on("POST /api/admin/bookings/{id}/check-in", { status: 201, body: adminJobBody() });
    renderInApp(<CheckInScreen />);
    fireEvent.change(await screen.findByRole("textbox", { name: "Phone or plate" }), { target: { value: "WXY 8812" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.change(await screen.findByRole("textbox", { name: "Mileage (km)" }), { target: { value: "42,000" } });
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

    const carryOn = await screen.findByRole("button", { name: "Carry on" });
    expect(carryOn.hasAttribute("disabled")).toBe(true);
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
    expect(screen.getByRole("button", { name: "Carry on" }).hasAttribute("disabled")).toBe(false);
  });

  it("moves focus to the before photos once the car is checked in here", async () => {
    jobRead();
    const { rerender } = renderInApp(<CheckInScreen />);
    await screen.findByRole("textbox", { name: "Phone or plate" });
    rerender(<CheckInScreen job={JOB} />);
    const photos = await screen.findByRole("heading", { name: "Before photos" });
    await waitFor(() => expect(document.activeElement).toBe(photos));
  });

  it("corrects the mileage and notes", async () => {
    jobRead();
    backend.on("PUT /api/admin/jobs/{id}/check-in", {
      status: 200,
      body: adminJobBody({ mileageKm: 48210, damageNotes: null }),
    });
    renderInApp(<CheckInScreen job={JOB} />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit mileage and notes" }));
    const form = screen.getByRole("form", { name: "Edit mileage and notes" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Mileage (km)" }), { target: { value: "48,210" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Damage notes" }), { target: { value: " " } });
    jobRead({}, { mileageKm: 48210, damageNotes: null });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("48,210")).toBeTruthy();
    expect(backend.callsTo("PUT /api/admin/jobs/{id}/check-in")[0]?.body).toEqual({
      mileageKm: 48210,
      damageNotes: null,
    });
    await waitFor(() => expect(screen.queryByRole("form", { name: "Edit mileage and notes" })).toBeNull());
  });

  it("undoes a wrong check-in after asking, and opens the Booking again", async () => {
    jobRead();
    backend.on("POST /api/admin/jobs/{id}/check-in/undo", { status: 200, body: { bookingId: BOOKING_ID } });
    renderInApp(<CheckInScreen job={JOB} />);
    fireEvent.click(await screen.findByRole("button", { name: "Undo check-in" }));
    expect(screen.getByRole("heading", { name: "Undo this check-in?" })).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/jobs/{id}/check-in/undo")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Undo check-in" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(`/check-in?branch=${CHERAS}&plate=WXY+8812`));
  });

  it("offers no undo once the Customer has been asked, or for a Walk-in", async () => {
    jobRead({}, adminJobBody({}, { awaitingCustomer: true, totalSen: 113100 }));
    const { unmount } = renderInApp(<CheckInScreen job={JOB} />);
    await screen.findByRole("button", { name: "Edit mileage and notes" });
    expect(screen.queryByRole("button", { name: "Undo check-in" })).toBeNull();
    unmount();
    jobRead({}, { bookingId: null });
    renderInApp(<CheckInScreen job={JOB} />);
    await screen.findByRole("button", { name: "Edit mileage and notes" });
    expect(screen.queryByRole("button", { name: "Undo check-in" })).toBeNull();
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

    fireEvent.change(within(editor).getByRole("textbox", { name: "Other work" }), {
      target: { value: "Bumper scratch touch-up" },
    });
    fireEvent.change(within(editor).getByRole("textbox", { name: "Price (RM)" }), { target: { value: "81" } });
    fireEvent.change(within(editor).getByRole("textbox", { name: "Minutes" }), { target: { value: "30" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Add line" }));
    // the new total shows before it's saved, and says so
    expect(within(editor).getByText("New total, not saved yet")).toBeTruthy();
    expect(within(editor).getByText("RM 1,131.00")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send to Customer" }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(within(editor).getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(within(editor).queryByText("New total, not saved yet")).toBeNull());
    expect(within(editor).getByText("RM 1,131.00")).toBeTruthy();
    expect(backend.callsTo("PUT /api/admin/jobs/{id}/agreed-work")[0]?.body).toEqual({
      lines: [
        { serviceId: SERVICE.finePolish },
        { serviceId: SERVICE.ceramic },
        { customDescription: "Bumper scratch touch-up", priceSen: 8100, durationMin: 30 },
      ],
    });
    expect(within(editor).getByText("RM 1,050.00")).toBeTruthy();
  });

  it("lists the accepted Quotation's work with the server's description and price, and can take it out", async () => {
    const quoted = {
      serviceId: null,
      quotationLineId: "0193b6c0-0000-7000-8000-000000001301",
      name: null,
      customDescription: "Paint correction, bonnet",
      priceSen: 45000,
      durationMin: 120,
      tierDiscountable: false,
    };
    const withQuote = adminJobBody({}, { lines: [...BOOKED_LINES, quoted], totalSen: 150000 });
    jobRead({ photos: [photoBody(0)] }, withQuote);
    backend.on("PUT /api/admin/jobs/{id}/agreed-work", { status: 200, body: withQuote });
    renderInApp(<CheckInScreen job={JOB} />);
    const editor = await screen.findByRole("region", { name: "Agreed Work" });
    expect(within(editor).getByText("Paint correction, bonnet")).toBeTruthy();
    expect(within(editor).getByText("RM 450.00")).toBeTruthy();

    // ticked and unticked again: nothing to save
    const wash = within(editor).getByRole("checkbox", { name: /Premium Car Wash/ });
    const saveButton = within(editor).getByRole("button", { name: "Save changes" });
    fireEvent.click(wash);
    expect(saveButton.hasAttribute("disabled")).toBe(false);
    fireEvent.click(wash);
    expect(saveButton.hasAttribute("disabled")).toBe(true);
    expect(within(editor).queryByText(/not saved yet/)).toBeNull();

    // in the order ticked; the Quotation's line goes by its id
    fireEvent.click(wash);
    fireEvent.click(saveButton);
    await waitFor(() => expect(backend.callsTo("PUT /api/admin/jobs/{id}/agreed-work")).toHaveLength(1));
    expect(backend.callsTo("PUT /api/admin/jobs/{id}/agreed-work")[0]?.body).toEqual({
      lines: [
        { serviceId: SERVICE.finePolish },
        { serviceId: SERVICE.ceramic },
        { serviceId: SERVICE.wash },
        { quotationLineId: quoted.quotationLineId },
      ],
    });
    await waitFor(() => expect(within(editor).queryByText(/not saved yet/)).toBeNull());

    fireEvent.click(within(editor).getByRole("button", { name: "Remove Paint correction, bonnet" }));
    expect(within(editor).queryByText("Paint correction, bonnet")).toBeNull();
    fireEvent.click(within(editor).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(backend.callsTo("PUT /api/admin/jobs/{id}/agreed-work")).toHaveLength(2));
    expect(backend.callsTo("PUT /api/admin/jobs/{id}/agreed-work")[1]?.body).toEqual({
      lines: [{ serviceId: SERVICE.finePolish }, { serviceId: SERVICE.ceramic }],
    });
  });

  it("holds the list still while a save is on its way, so no change is lost", async () => {
    jobRead();
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    backend.on("PUT /api/admin/jobs/{id}/agreed-work", async () => {
      await held;
      return { status: 200, body: adminJobBody({}, { version: 2 }) };
    });
    renderInApp(<CheckInScreen job={JOB} />);
    const editor = () => within(screen.getByRole("region", { name: "Agreed Work" }));
    const polish = () => editor().getByRole("checkbox", { name: /Fine Polish/ }) as HTMLInputElement;
    await screen.findByRole("region", { name: "Agreed Work" });
    fireEvent.click(editor().getByRole("checkbox", { name: /Premium Car Wash/ }));
    fireEvent.click(editor().getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(polish().disabled).toBe(true));
    expect((editor().getByRole("textbox", { name: "Other work" }) as HTMLInputElement).disabled).toBe(true);
    answer();
    expect(await screen.findByText("Version 2")).toBeTruthy();
    expect(polish().disabled).toBe(false);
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
    const dearer = { totalSen: 113100 };
    jobRead({ photos: [photoBody(0)] }, { agreedWork: agreedWorkBody(dearer) });
    const waiting = { ...dearer, awaitingCustomer: true };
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

  it("asks nothing when the price hasn't gone up: one button carries on", async () => {
    jobRead({ photos: [photoBody(0)] });
    const agreed = adminJobBody({}, { status: "agreed", approval: "price_down" });
    backend.on("POST /api/admin/jobs/{id}/agreed-work/send", { status: 200, body: agreed });
    renderInApp(<CheckInScreen job={JOB} />);
    const carryOn = await screen.findByRole("button", { name: "Carry on" });
    expect(screen.getByText("The total is what Ahmad Rizal booked.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send to Customer" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Confirmed in person" })).toBeNull();
    jobRead({ photos: [photoBody(0)] }, agreed);
    fireEvent.click(carryOn);
    // then only what was agreed is listed, not the whole menu greyed out
    await waitFor(() => expect(screen.queryAllByRole("checkbox")).toHaveLength(0));
    const work = screen.getByRole("region", { name: "Agreed Work" });
    expect(within(work).getByText("Fine Polish")).toBeTruthy();
    expect(within(work).queryByText("Premium Car Wash")).toBeNull();
  });

  it("records a yes given in person", async () => {
    jobRead({ photos: [photoBody(0)] }, { agreedWork: agreedWorkBody({ totalSen: 113100 }) });
    backend.on("POST /api/admin/jobs/{id}/agreed-work/send", {
      status: 200,
      body: adminJobBody({}, { status: "agreed", approval: "in_person" }),
    });
    renderInApp(<CheckInScreen job={JOB} />);
    const confirm = await screen.findByRole("button", { name: "Confirmed in person" });
    expect(currentStep()).toBe("Agreed Work");
    expect(screen.getByText("Step 3 of 4")).toBeTruthy();
    jobRead({ photos: [photoBody(0)] }, adminJobBody({}, { status: "agreed", approval: "in_person" }));
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(backend.callsTo("POST /api/admin/jobs/{id}/agreed-work/send")[0]?.body).toEqual({
        mode: "confirmed_in_person",
      }),
    );

    // the next card takes focus, so it scrolls into view
    const detailer = await screen.findByRole("heading", { name: "Assign a Detailer" });
    await waitFor(() => expect(document.activeElement).toBe(detailer));
    // the browser's own focus ring shows where it went
    expect(detailer.className).not.toContain("outline-none");
    expect(currentStep()).toBe("Detailer");
    expect(screen.getByText("Step 4 of 4")).toBeTruthy();
  });

  it("titles the Detailer card, and says why nothing needed approving under it", async () => {
    jobRead({ photos: [photoBody(0)] }, adminJobBody({}, { status: "agreed", approval: null }));
    renderInApp(<CheckInScreen job={JOB} />);
    const card = await screen.findByRole("region", { name: "Assign a Detailer" });
    expect(within(card).getByText("The total didn't go up, so there was nothing to approve.")).toBeTruthy();
    // coming back to a Job leaves focus where it was
    expect(document.activeElement).toBe(document.body);
  });

  it("leaves focus alone when a Job is opened", async () => {
    jobRead();
    renderInApp(<CheckInScreen job={JOB} />);
    await screen.findByRole("region", { name: "Before photos" });
    await screen.findByRole("region", { name: "Agreed Work" });
    expect(document.activeElement).toBe(document.body);
  });

  it("shows how far check-in has got", async () => {
    const { unmount } = renderInApp(<CheckInScreen />);
    await screen.findByRole("textbox", { name: "Phone or plate" });
    expect(
      within(screen.getByRole("list", { name: "Check-in steps" }))
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Car in", "Photos", "Agreed Work", "Detailer"]);
    expect(currentStep()).toBe("Car in");
    expect(screen.getByText("Step 1 of 4")).toBeTruthy();
    unmount();

    jobRead();
    renderInApp(<CheckInScreen job={JOB} />);
    await screen.findByRole("region", { name: "Before photos" });
    expect(currentStep()).toBe("Photos");
    expect(screen.getByText("Step 2 of 4")).toBeTruthy();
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

    const done = await screen.findByRole("heading", { name: "In progress with Amir in Bay G2." });
    await waitFor(() => expect(document.activeElement).toBe(done));
    expect(backend.callsTo("POST /api/admin/jobs/{id}/assign")[0]?.body).toEqual({ detailerLoginId: AMIR });
    expect(screen.getByRole("link", { name: "Check in the next car" }).getAttribute("href")).toBe("/check-in");
  });

  it("offers a retry when the Job doesn't load, and tells the outcome in Bahasa Melayu", async () => {
    backend.on("GET /api/admin/jobs/{id}/check-in", problemReply("internal", 500));
    renderInApp(<CheckInScreen job={JOB} />, "ms");
    expect(screen.getByRole("status", { name: "Memuatkan" })).toBeTruthy();
    const retry = await screen.findByRole("button", { name: "Cuba lagi" });
    jobRead({ photos: [photoBody(0)] }, adminJobBody({}, { status: "agreed", approval: "in_app" }));
    fireEvent.click(retry);
    expect(await screen.findByText("Ahmad Rizal bersetuju dalam aplikasi.")).toBeTruthy();
  });

  it("says when the Job is outside the actor's Branch", async () => {
    backend.on("GET /api/admin/jobs/{id}/check-in", problemReply("forbidden", 403));
    renderInApp(<CheckInScreen job={JOB} />);
    expect(await screen.findByText("You don't have access to this.")).toBeTruthy();
  });
});
