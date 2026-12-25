// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MyQuotations } from "@/components/club/quotes/my-quotations";
import { NewQuotationRequest } from "@/components/club/quotes/new-request";
import { QuotationDetail } from "@/components/club/quotes/quotation-detail";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { BRANCHES, CLOCK, VEHICLES, optionsBody } from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { catalogueBody } from "./support/public-site";
import {
  CHERAS,
  CIVIC,
  KOTA_DAMANSARA,
  OTHER_REQUEST,
  PHOTO,
  QUOTATION,
  QUOTATION_BOOKING,
  QUOTATION_CHECKOUT,
  REQUEST,
  WINDOW_FILM,
  X5,
  myt,
  quotationBody,
  quotationBookingBody,
  quotationStartsBody,
  requestBody,
  summaryBody,
} from "./support/quotations";
import { renderInApp } from "./support/render";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/quotes" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const OLD_KLANG_ROAD = {
  id: "0193b6c0-0000-7000-8000-000000000903",
  code: "okr",
  name: { en: "Old Klang Road", ms: "Old Klang Road", "zh-CN": "旧巴生路" },
  appointmentRecommended: false,
  doesFilm: false,
  phone: "+601100009905",
  whatsapp: "+601100009906",
};

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  backend.on("GET /api/club/vehicles", { status: 200, body: { vehicles: VEHICLES } });
  backend.on("GET /api/club/branches", {
    status: 200,
    body: { branches: [...BRANCHES.branches, OLD_KLANG_ROAD] },
  });
  backend.on("GET /api/public/clock", { status: 200, body: CLOCK });
});

const photo = (name: string, type = "image/jpeg") => new File([new Uint8Array(2048).fill(7)], name, { type });

// the presigned POST goes straight to the bucket, here the fake backend
function acceptUploads() {
  let n = 0;
  backend.on("POST /api/club/uploads", () => ({
    status: 201,
    body: {
      uploadId: `0193b6c0-0000-7000-8000-00000000190${++n}`,
      url: `${backend.url}/bucket`,
      fields: { key: `quarantine/${n}`, policy: "cG9saWN5" },
      expiresAt: "2026-12-12T00:05:00.000Z",
    },
  }));
  backend.on("POST /bucket", { status: 204 });
  backend.on("POST /api/club/uploads/{uploadId}/complete", (call) => ({
    status: 201,
    body: {
      id: PHOTO[Number(call.path.split("/")[4]!.slice(-1)) - 1],
      purpose: "quotation_request",
      ownerId: REQUEST,
      width: 1600,
      height: 1200,
    },
  }));
}

async function fillRequest() {
  fireEvent.click(await screen.findByRole("radio", { name: /Honda Civic FE/ }));
  fireEvent.click(screen.getByRole("radio", { name: /Cheras/ }));
  fireEvent.change(screen.getByRole("textbox", { name: "Coverage wanted" }), {
    target: { value: "Full front PPF" },
  });
}

describe("Quotation Request", () => {
  it("offers only the Branches the server says do film, then sends the request and its photos", async () => {
    backend.on("POST /api/club/quotation-requests", {
      status: 201,
      body: requestBody({ status: "open", quotation: null }),
    });
    acceptUploads();
    renderInApp(<NewQuotationRequest />);

    const branches = await screen.findByRole("radiogroup", { name: "Branch" });
    expect(
      within(branches)
        .getAllByRole("radio")
        .map((r) => r.closest("label")?.textContent),
    ).toEqual([expect.stringContaining("Cheras"), expect.stringContaining("Kota Damansara")]);
    await fillRequest();
    fireEvent.change(screen.getByLabelText("Add photos"), {
      target: { files: [photo("front.jpg"), photo("side.png", "image/png")] },
    });
    expect(screen.getByText("front.jpg")).toBeTruthy();
    expect(screen.getByText("side.png")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));

    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/quotes/${REQUEST}`));
    expect(backend.callsTo("POST /api/club/quotation-requests").map((c) => c.body)).toEqual([
      { branchId: CHERAS, vehicleId: CIVIC, coverage: "Full front PPF" },
    ]);
    expect(backend.callsTo("POST /api/club/uploads").map((c) => c.body)).toEqual([
      { purpose: "quotation_request", ownerId: REQUEST, contentType: "image/jpeg", bytes: 2048 },
      { purpose: "quotation_request", ownerId: REQUEST, contentType: "image/png", bytes: 2048 },
    ]);
    const posted = backend.callsTo("POST /bucket");
    expect(posted).toHaveLength(2);
    expect(String(posted[0]!.body)).toContain("quarantine/1");
    expect(backend.callsTo("POST /api/club/uploads/{uploadId}/complete")).toHaveLength(2);
  });

  it("picks the Service the public site handed over, and fills the coverage from its options", async () => {
    backend.on("GET /api/public/catalogue", { status: 200, body: catalogueBody() });
    backend.on("POST /api/club/quotation-requests", {
      status: 201,
      body: requestBody({ status: "open", quotation: null }),
    });
    renderInApp(<NewQuotationRequest search={{ service: "partial_ppf" }} />);

    const services = await screen.findByRole("radiogroup", { name: "Service" });
    expect(
      within(services)
        .getAllByRole("radio")
        .map((r) => r.closest("label")?.textContent),
    ).toEqual(["Partial PPF", "Full Car PPF", "Headlights & Side Mirrors PPF", "Window Film"]);
    expect(within(services).getByRole("radio", { name: "Partial PPF" })).toHaveProperty("checked", true);

    const coverage = screen.getByRole("textbox", { name: "Coverage wanted" });
    const options = screen.getByRole("group", { name: "Tap to fill" });
    fireEvent.click(within(options).getByRole("button", { name: "Full front, with fenders and mirrors" }));
    expect(coverage).toHaveProperty("value", "Full front, with fenders and mirrors");

    fireEvent.click(within(services).getByRole("radio", { name: "Window Film" }));
    fireEvent.click(within(options).getByRole("button", { name: "Windscreen only" }));
    expect(coverage).toHaveProperty("value", "Windscreen only");

    fireEvent.click(screen.getByRole("radio", { name: /Honda Civic FE/ }));
    fireEvent.click(screen.getByRole("radio", { name: /Cheras/ }));
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/quotes/${REQUEST}`));
    // the Service goes as its own field, the coverage as typed
    expect(backend.callsTo("POST /api/club/quotation-requests").map((c) => c.body)).toEqual([
      { branchId: CHERAS, vehicleId: CIVIC, serviceId: WINDOW_FILM.id, coverage: "Windscreen only" },
    ]);
  });

  it("lets the whole 500 characters go to the coverage when a Service is picked", async () => {
    backend.on("GET /api/public/catalogue", { status: 200, body: catalogueBody() });
    renderInApp(<NewQuotationRequest search={{ service: "window_film" }} />);
    await screen.findByRole("radiogroup", { name: "Service" });
    expect(screen.getByRole("textbox", { name: "Coverage wanted" }).getAttribute("maxlength")).toBe("500");
  });

  it("says when the Branch doesn't offer the Service picked", async () => {
    backend.on("GET /api/public/catalogue", { status: 200, body: catalogueBody() });
    backend.on("POST /api/club/quotation-requests", problemReply("service-not-offered", 422));
    renderInApp(<NewQuotationRequest search={{ service: "window_film" }} />);
    await fillRequest();
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(
      await screen.findByText("That Branch doesn't offer this Service. Pick another Branch or Service."),
    ).toBeTruthy();
  });

  it("still wants coverage typed or tapped when a Service is picked", async () => {
    backend.on("GET /api/public/catalogue", { status: 200, body: catalogueBody() });
    renderInApp(<NewQuotationRequest search={{ service: "partial_ppf" }} />);
    await screen.findByRole("radiogroup", { name: "Service" });
    fireEvent.click(screen.getByRole("radio", { name: /Honda Civic FE/ }));
    fireEvent.click(screen.getByRole("radio", { name: /Cheras/ }));
    const send = screen.getByRole("button", { name: "Send request" });
    expect(send.hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Coverage wanted" }), { target: { value: "   " } });
    expect(send.hasAttribute("disabled")).toBe(true);
    fireEvent.click(send);
    expect(backend.callsTo("POST /api/club/quotation-requests")).toHaveLength(0);
  });

  it("picks no Service from a code that isn't a quoted one", async () => {
    backend.on("GET /api/public/catalogue", { status: 200, body: catalogueBody() });
    renderInApp(<NewQuotationRequest search={{ service: "fine_polish" }} />);
    const services = await screen.findByRole("radiogroup", { name: "Service" });
    expect(
      within(services)
        .getAllByRole("radio")
        .filter((r) => (r as HTMLInputElement).checked),
    ).toEqual([]);
    expect(within(services).queryByRole("radio", { name: "Fine Polish" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Tap to fill" })).toBeNull();
  });

  it("needs a car, a Branch and the coverage before it sends", async () => {
    renderInApp(<NewQuotationRequest />);
    const send = await screen.findByRole("button", { name: "Send request" });
    expect(send.hasAttribute("disabled")).toBe(true);
    await fillRequest();
    expect(send.hasAttribute("disabled")).toBe(false);
    expect(screen.getByRole("radio", { name: /BKT 4410/ }).hasAttribute("disabled")).toBe(true);
  });

  it("names what's still missing beside Send request", async () => {
    renderInApp(<NewQuotationRequest />);
    const bar = await screen.findByRole("group", { name: "Send your request" });
    expect(within(bar).getByText("Next: pick a car")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /Honda Civic FE/ }));
    expect(within(bar).getByText("Next: pick a Branch")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: /Cheras/ }));
    expect(within(bar).getByText("Next: say what you'd like covered")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Coverage wanted" }), { target: { value: "Full front PPF" } });
    expect(within(bar).queryByText(/^Next:/)).toBeNull();
    expect(within(bar).getByRole("button", { name: "Send request" }).hasAttribute("disabled")).toBe(false);
  });

  it("refuses a photo type the bucket won't take", async () => {
    renderInApp(<NewQuotationRequest />);
    await fillRequest();
    fireEvent.change(screen.getByLabelText("Add photos"), { target: { files: [photo("car.heic", "image/heic")] } });
    expect(await screen.findByText("car.heic isn't a JPEG, PNG or WebP photo.")).toBeTruthy();
  });

  it("still opens the request when a photo fails, and says which", async () => {
    backend.on("POST /api/club/quotation-requests", {
      status: 201,
      body: requestBody({ status: "open", quotation: null }),
    });
    acceptUploads();
    backend.on("POST /api/club/uploads/{uploadId}/complete", problemReply("not-an-image", 422));
    renderInApp(<NewQuotationRequest />);
    await fillRequest();
    fireEvent.change(screen.getByLabelText("Add photos"), { target: { files: [photo("front.jpg")] } });
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));

    expect(await screen.findByText("Your request was sent, but these photos didn't upload: front.jpg")).toBeTruthy();
    expect(screen.getByRole("link", { name: "See your request" }).getAttribute("href")).toBe(`/quotes/${REQUEST}`);
    expect(router.push).not.toHaveBeenCalled();
  });

  it("phrases the server's refusal", async () => {
    backend.on("POST /api/club/quotation-requests", problemReply("vehicle-held", 409));
    renderInApp(<NewQuotationRequest />);
    await fillRequest();
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText("This car is held: confirm it at a Branch first.")).toBeTruthy();
  });

  it("shows a skeleton while loading, and a retry when loading fails", async () => {
    backend.on("GET /api/club/vehicles", problemReply("internal", 500));
    renderInApp(<NewQuotationRequest />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();
  });

  it("reads in Chinese too", async () => {
    renderInApp(<NewQuotationRequest />, "zh-CN");
    expect(await screen.findByRole("heading", { level: 1, name: "申请报价" })).toBeTruthy();
  });
});

const requests = (list: Record<string, unknown>[]) =>
  backend.on("GET /api/club/quotation-requests", { status: 200, body: { requests: list } });

describe("my Quotations", () => {
  it("lists each request with its car, Branch, where it stands and the server's total", async () => {
    requests([
      requestBody({ id: OTHER_REQUEST, status: "open", quotation: null, vehicleId: X5, branchId: KOTA_DAMANSARA }),
      requestBody(),
    ]);
    renderInApp(<MyQuotations />);

    const list = await screen.findByRole("list", { name: "Your Quotation Requests" });
    const [waiting, ready] = within(list).getAllByRole("listitem");
    expect(await within(waiting!).findByText("BMW X5")).toBeTruthy();
    expect(await within(waiting!).findByText(/Kota Damansara/)).toBeTruthy();
    expect(within(waiting!).getByText("Waiting")).toBeTruthy();
    expect(within(ready!).getByText("Ready")).toBeTruthy();
    expect(within(ready!).getByText("RM 2,333.33")).toBeTruthy();
    expect(within(ready!).getByRole("link").getAttribute("href")).toBe(`/quotes/${REQUEST}`);
    expect(screen.getByRole("link", { name: "Request a Quotation" }).getAttribute("href")).toBe("/quotes/new");
  });

  it("names the Service a request is for ahead of its coverage", async () => {
    requests([requestBody({ service: WINDOW_FILM, coverage: "Windscreen only" })]);
    renderInApp(<MyQuotations />, "ms");
    const list = await screen.findByRole("list");
    expect(within(list).getByText("Filem Tingkap · Windscreen only")).toBeTruthy();
  });

  it("names every state the server can be in", async () => {
    const quoted = (status: string, revision = 1) => requestBody({ quotation: summaryBody({ status, revision }) });
    requests(
      [
        requestBody({ status: "inspection_booked", quotation: null }),
        quoted("issued", 2),
        quoted("accepted"),
        quoted("declined"),
        quoted("expired"),
      ].map((r, i) => ({ ...r, id: `0193b6c0-0000-7000-8000-00000000200${i}` })),
    );
    renderInApp(<MyQuotations />);
    const list = await screen.findByRole("list", { name: "Your Quotation Requests" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((li) => li.querySelector("[data-state]")?.textContent),
    ).toEqual(["Inspection Visit booked", "Revised", "Accepted", "Declined", "Expired"]);
  });

  it("invites a first request when there are none", async () => {
    requests([]);
    renderInApp(<MyQuotations />);
    expect(await screen.findByText("No Quotations yet")).toBeTruthy();
  });

  it("shows a skeleton while loading, and a retry when loading fails, on the list", async () => {
    backend.on("GET /api/club/quotation-requests", problemReply("internal", 500));
    renderInApp(<MyQuotations />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    requests([]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No Quotations yet")).toBeTruthy();
  });
});

describe("one Quotation", () => {
  const quotation = (over: Record<string, unknown> = {}) =>
    backend.on("GET /api/club/quotations/{id}", { status: 200, body: quotationBody(over) });
  const starts = (over: Record<string, unknown> = {}) =>
    backend.on("GET /api/club/quotations/{id}/availability", { status: 200, body: quotationStartsBody(over) });
  const terms = (acceptedAt: string | null = null) =>
    backend.on("GET /api/club/booking/options", {
      status: 200,
      body: optionsBody({ terms: { version: 3, acceptedAt } }),
    });
  const quoted = (over: Record<string, unknown> = {}) => requests([requestBody({ quotation: summaryBody(over) })]);
  const startCalls = () =>
    backend.callsTo("GET /api/club/quotations/{id}/availability").map((c) => c.query.get("date"));
  // the amount is spaced with a no-break space
  const PAY = /^Pay RM\s700\.01 Deposit$/;

  beforeEach(() => {
    quoted();
    quotation();
    starts();
    terms();
  });

  it("shows the lines, total, Deposit and expiry exactly as the server sent them", async () => {
    renderInApp(<QuotationDetail id={REQUEST} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Honda Civic FE" })).toBeTruthy();
    const lines = await screen.findByRole("region", { name: "What's included" });
    expect(within(lines).getByText("SunTek PPF, bonnet and bumper")).toBeTruthy();
    expect(within(lines).getByText("RM 1,999.00")).toBeTruthy();
    expect(within(lines).getByText("RM 334.33")).toBeTruthy();
    expect(within(lines).getByText("RM 2,333.33")).toBeTruthy();
    expect(within(lines).getByText("Deposit to pay now")).toBeTruthy();
    expect(within(lines).getByText("RM 700.01")).toBeTruthy();
    expect(screen.getByText("2 days at the Branch")).toBeTruthy();
    expect(screen.getByText(/^Valid until .*26 Dec 2026/)).toBeTruthy();
    expect(screen.getByText("Sent by Farid (demo)")).toBeTruthy();
    expect(screen.getByText("Ready")).toBeTruthy();
    expect(backend.callsTo("GET /api/club/quotations/{id}")[0]?.path).toBe(`/api/club/quotations/${QUOTATION}`);
  });

  it("leads back to all Quotations with a tap target at least 44 px tall", async () => {
    renderInApp(<QuotationDetail id={REQUEST} />);
    const back = await screen.findByRole("link", { name: /All Quotations/ });
    expect(back.getAttribute("href")).toBe("/quotes");
    expect(back.className).toMatch(/\bmin-h-11\b/);
  });

  it("accepts at a start the server offers, holds the Film Bay and goes to the payment page", async () => {
    backend.on("POST /api/club/quotations/{id}/accept", { status: 201, body: quotationBookingBody() });
    renderInApp(<QuotationDetail id={REQUEST} />);
    const times = await screen.findByRole("radiogroup", { name: "Start time" });
    expect(startCalls()).toEqual(["2026-12-12"]);
    expect(
      within(times)
        .getAllByRole("radio")
        .map((r) => r.getAttribute("aria-label")),
    ).toEqual(["10:00 ready Sun", "13:30 ready Mon"]);
    // a Film job keeps the car overnight, so every time says when it's ready
    expect(screen.getByText("A time with “ready” and a day under it keeps your car with us until then.")).toBeTruthy();
    fireEvent.click(within(times).getByRole("radio", { name: /^13:30\s*ready Mon$/ }));
    expect(
      screen.getByText(/^Drop off Sat, 12 Dec 2026, 13:30\. Ready around Mon, 14 Dec 2026, 13:30\.$/),
    ).toBeTruthy();
    expect(screen.getByText("We hold the Film Bay for 15 minutes while you pay the Deposit.")).toBeTruthy();

    const pay = screen.getByRole("button", { name: PAY });
    expect(pay.hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "I accept the Booking Terms" }));
    fireEvent.click(pay);

    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/pay/${QUOTATION_CHECKOUT}`));
    const [call] = backend.callsTo("POST /api/club/quotations/{id}/accept");
    expect(call?.path).toBe(`/api/club/quotations/${QUOTATION}/accept`);
    expect(call?.body).toEqual({ start: myt("2026-12-12", "13:30"), acceptTermsVersion: 3 });
    const [options] = backend.callsTo("GET /api/club/booking/options");
    expect([options?.query.get("branchId"), options?.query.get("vehicleId")]).toEqual([CHERAS, CIVIC]);
  });

  it("doesn't ask for Terms the Member has already accepted", async () => {
    terms("2026-01-01T00:00:00.000Z");
    backend.on("POST /api/club/quotations/{id}/accept", { status: 201, body: quotationBookingBody() });
    renderInApp(<QuotationDetail id={REQUEST} />);
    fireEvent.click(await screen.findByRole("radio", { name: /^10:00\s*ready Sun$/ }));
    expect(screen.getByText("You've accepted the current Booking Terms.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: PAY }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect(backend.callsTo("POST /api/club/quotations/{id}/accept")[0]?.body).toEqual({
      start: myt("2026-12-12", "10:00"),
    });
  });

  it("says when no start is free that day and offers the next", async () => {
    starts({ starts: [] });
    renderInApp(<QuotationDetail id={REQUEST} />);
    expect(await screen.findByText("No start on Sat 12 Dec has a Film Bay free for all the days needed.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try Sun 13 Dec" }));
    await waitFor(() => expect(startCalls().at(-1)).toBe("2026-12-13"));
  });

  it("declines after asking once", async () => {
    backend.on("POST /api/club/quotations/{id}/decline", (call) => {
      quoted({ status: "declined" });
      return { status: 200, body: quotationBody({ status: "declined", id: call.path.split("/")[4] }) };
    });
    renderInApp(<QuotationDetail id={REQUEST} />);
    fireEvent.click(await screen.findByRole("button", { name: "Decline" }));
    expect(screen.getByText("Decline this Quotation? It can't be accepted afterwards.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Yes, decline" }));

    expect(await screen.findByText("You declined this Quotation.")).toBeTruthy();
    expect(backend.callsTo("POST /api/club/quotations/{id}/decline")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: PAY })).toBeNull();
  });

  it("marks a revised Quotation and still lets it be accepted", async () => {
    quoted({ revision: 2 });
    quotation({ revision: 2 });
    renderInApp(<QuotationDetail id={REQUEST} />);
    expect(await screen.findByText("The Branch revised this Quotation. It replaces the earlier one.")).toBeTruthy();
    expect(screen.getByText("Revision 2")).toBeTruthy();
    expect(await screen.findByRole("radiogroup", { name: "Start time" })).toBeTruthy();
  });

  it.each([
    ["expired", "This Quotation has expired. Ask Cheras to revise it."],
    ["accepted", "You accepted this Quotation."],
    ["declined", "You declined this Quotation."],
  ])("says when it's %s and offers nothing to press", async (status, text) => {
    quoted({ status });
    quotation({ status, bookingId: status === "accepted" ? QUOTATION_BOOKING : null });
    renderInApp(<QuotationDetail id={REQUEST} />);
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.getByText("RM 2,333.33")).toBeTruthy();
    expect(screen.queryByText("Deposit to pay now")).toBeNull();
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Start time" })).toBeNull();
    expect(startCalls()).toEqual([]);
  });

  it("leads an accepted Quotation to the Booking it became", async () => {
    quoted({ status: "accepted" });
    quotation({ status: "accepted", bookingId: QUOTATION_BOOKING });
    renderInApp(<QuotationDetail id={REQUEST} />);
    await screen.findByText("You accepted this Quotation.");
    expect(screen.getByRole("link", { name: "View Booking" }).getAttribute("href")).toBe(
      `/bookings/${QUOTATION_BOOKING}`,
    );
    expect(screen.queryByText(/on Home/)).toBeNull();
  });

  it.each([
    ["the booking options", "GET /api/club/booking/options"],
    ["the clock", "GET /api/public/clock"],
  ])("says so when %s can't be loaded, and still lets the Member decline", async (_, route) => {
    backend.on(route, problemReply("internal", 500));
    renderInApp(<QuotationDetail id={REQUEST} />);
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Decline" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: PAY })).toBeNull();
    if (route.includes("clock")) backend.on(route, { status: 200, body: CLOCK });
    else terms();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("radiogroup", { name: "Start time" })).toBeTruthy();
  });

  it("turns an expiry found at accept time into the expired state", async () => {
    backend.on("POST /api/club/quotations/{id}/accept", problemReply("quotation-expired", 409));
    terms("2026-01-01T00:00:00.000Z");
    renderInApp(<QuotationDetail id={REQUEST} />);
    fireEvent.click(await screen.findByRole("radio", { name: /^10:00\s*ready Sun$/ }));
    fireEvent.click(screen.getByRole("button", { name: PAY }));
    expect(await screen.findByText("This Quotation has expired. Ask the Branch to revise it.")).toBeTruthy();
  });

  it.each([
    [
      "open",
      "Waiting for Cheras",
      "The Branch will send a Quotation, or book a free Inspection Visit to see the car first.",
    ],
    [
      "inspection_booked",
      "Inspection Visit booked",
      "Cheras will look at the car at the visit, then send the Quotation. The visit is on Home.",
    ],
  ])("explains a %s request still waiting for its Quotation", async (status, title, body) => {
    requests([requestBody({ status, quotation: null })]);
    renderInApp(<QuotationDetail id={REQUEST} />);
    expect(await screen.findByRole("heading", { name: title })).toBeTruthy();
    expect(await screen.findByText(body)).toBeTruthy();
    expect(screen.getByText("Full front PPF")).toBeTruthy();
    expect(backend.callsTo("GET /api/club/quotations/{id}")).toEqual([]);
  });

  it("says when there's no such request, why that might be, and where to go instead", async () => {
    requests([]);
    renderInApp(<QuotationDetail id={REQUEST} />);
    expect(
      await screen.findByRole("heading", { level: 1, name: "We couldn't find this Quotation Request" }),
    ).toBeTruthy();
    expect(screen.getByText("The link may be mistyped, or the request may belong to another account.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "See your Quotations" }).getAttribute("href")).toBe("/quotes");
    expect((await screen.findByRole("link", { name: "WhatsApp Cheras" })).getAttribute("href")).toMatch(
      /^https:\/\/wa\.me\//,
    );
  });

  it("shows a skeleton while loading, and a retry when the Quotation fails to load", async () => {
    backend.on("GET /api/club/quotations/{id}", problemReply("internal", 500));
    renderInApp(<QuotationDetail id={REQUEST} />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    quotation();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("RM 2,333.33")).toBeTruthy();
  });

  it("reads in Bahasa Melayu too", async () => {
    renderInApp(<QuotationDetail id={REQUEST} />, "ms");
    expect(await screen.findByText("Dihantar oleh Farid (demo)")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Tolak" })).toBeTruthy();
  });
});
