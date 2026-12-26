// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { QuotationsScreen } from "@/components/admin/quotations/quotations-screen";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { CLOCK } from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import {
  CHERAS,
  KOTA_DAMANSARA,
  PHOTO,
  QUOTATION,
  REQUEST,
  WINDOW_FILM,
  inboxRequest,
  myt,
  quotationBody,
  summaryBody,
  visitBody,
  visitStartsBody,
} from "./support/quotations";
import { renderInApp } from "./support/render";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/quotations" }));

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
  code: "OKR",
  name: { en: "Old Klang Road", ms: "Old Klang Road", "zh-CN": "旧巴生路" },
  doesFilm: false,
};
const BRANCHES = [
  OLD_KLANG_ROAD,
  { id: CHERAS, code: "CHR", name: { en: "Cheras", ms: "Cheras", "zh-CN": "蕉赖" }, doesFilm: true },
  {
    id: KOTA_DAMANSARA,
    code: "KD",
    name: { en: "Kota Damansara", ms: "Kota Damansara", "zh-CN": "哥打白沙罗" },
    doesFilm: true,
  },
];

const inbox = (requests: Record<string, unknown>[]) =>
  backend.on("GET /api/admin/quotation-requests", { status: 200, body: { requests } });

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  backend.on("GET /api/admin/branches", { status: 200, body: { branches: BRANCHES } });
  backend.on("GET /api/public/clock", { status: 200, body: CLOCK });
  backend.on("GET /api/admin/photos/{photoId}/link", (call) => ({
    status: 200,
    body: {
      url: `https://bucket.example.test/clean/${call.path.split("/")[4]}.webp`,
      expiresAt: myt("2026-12-12", "08:05"),
    },
  }));
  inbox([inboxRequest()]);
});

const card = async () => (await screen.findAllByRole("article"))[0]!;
const field = (scope: HTMLElement, name: string) => within(scope).getByRole("textbox", { name });

describe("the Quotations inbox", () => {
  it("lists the Branch's requests with photos and the full phone, with Call and WhatsApp", async () => {
    renderInApp(<QuotationsScreen />);
    const request = await card();
    expect(within(request).getByRole("heading", { name: "Ahmad (demo)" })).toBeTruthy();
    expect(within(request).getByText("Honda Civic FE · WXY 8812 · Medium")).toBeTruthy();
    expect(within(request).getByText("Full front PPF")).toBeTruthy();
    expect(within(request).getByText("New")).toBeTruthy();
    expect(within(request).getByText("011-0000 1001")).toBeTruthy();
    expect(within(request).getByRole("link", { name: "Call 011-0000 1001" }).textContent).toBe("Call");
    expect(within(request).getByRole("link", { name: "WhatsApp 011-0000 1001" }).textContent).toBe("WhatsApp");
    expect(within(request).getByRole("link", { name: "Call 011-0000 1001" }).getAttribute("href")).toBe(
      "tel:+601100001001",
    );
    expect(within(request).getByRole("link", { name: "WhatsApp 011-0000 1001" }).getAttribute("href")).toBe(
      "https://wa.me/601100001001",
    );
    const first = await within(request).findByRole("img", { name: "Photo 1 of 2" });
    expect(first.getAttribute("src")).toBe(`https://bucket.example.test/clean/${PHOTO[0]}.webp`);
    expect(await within(request).findByRole("img", { name: "Photo 2 of 2" })).toBeTruthy();
    expect(backend.callsTo("GET /api/admin/quotation-requests")[0]?.query.get("branchId")).toBe(CHERAS);
  });

  it("names the Service the Customer picked ahead of the coverage, in the reader's language", async () => {
    inbox([inboxRequest({ service: WINDOW_FILM, coverage: "Windscreen only" })]);
    const shown = renderInApp(<QuotationsScreen />);
    expect(within(await card()).getByText("Window Film · Windscreen only")).toBeTruthy();
    shown.unmount();

    renderInApp(<QuotationsScreen />, "zh-CN");
    expect(within(await card()).getByText("车窗隔热膜 · Windscreen only")).toBeTruthy();
  });

  it("asks for the Branch picked, and links to the others", async () => {
    renderInApp(<QuotationsScreen branch={KOTA_DAMANSARA} />);
    await card();
    expect(backend.callsTo("GET /api/admin/quotation-requests")[0]?.query.get("branchId")).toBe(KOTA_DAMANSARA);
    const branches = screen.getByRole("navigation", { name: "Branches" });
    expect(within(branches).getByRole("link", { name: "Cheras" }).getAttribute("href")).toBe(
      `/quotations?branch=${CHERAS}`,
    );
    expect(within(branches).getByRole("link", { name: "Kota Damansara" }).getAttribute("aria-current")).toBe("page");
  });

  it("offers only the Branches that do film, even when asked for another", async () => {
    renderInApp(<QuotationsScreen branch={OLD_KLANG_ROAD.id} />);
    await card();
    expect(backend.callsTo("GET /api/admin/quotation-requests")[0]?.query.get("branchId")).toBe(CHERAS);
    const branches = screen.getByRole("navigation", { name: "Branches" });
    expect(
      within(branches)
        .getAllByRole("link")
        .map((l) => l.textContent),
    ).toEqual(["Cheras", "Kota Damansara"]);
  });

  it("says so when none of the Branches does film", async () => {
    backend.on("GET /api/admin/branches", { status: 200, body: { branches: [OLD_KLANG_ROAD] } });
    renderInApp(<QuotationsScreen />);
    expect(await screen.findByText("None of your Branches does PPF or window film.")).toBeTruthy();
    expect(backend.callsTo("GET /api/admin/quotation-requests")).toEqual([]);
  });

  it("writes a Quotation: the lines and days go up, and the total, Deposit and expiry come back", async () => {
    backend.on("POST /api/admin/quotations", (call) => {
      inbox([inboxRequest({ status: "quoted", quotation: summaryBody() })]);
      return { status: 201, body: quotationBody({ requestId: (call.body as { requestId: string }).requestId }) };
    });
    renderInApp(<QuotationsScreen />);
    fireEvent.click(within(await card()).getByRole("button", { name: "Write Quotation" }));

    const form = screen.getByRole("form", { name: "Quotation for Ahmad (demo)" });
    expect(
      within(form).getByText("The total is worked out when you send it, and the Quotation stays valid for 14 days."),
    ).toBeTruthy();
    fireEvent.change(field(form, "Line 1: Item"), { target: { value: "SunTek PPF, bonnet and bumper" } });
    fireEvent.change(field(form, "Line 1: Price (RM)"), { target: { value: "1999" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add a line" }));
    fireEvent.change(field(form, "Line 2: Item"), { target: { value: "Headlights" } });
    fireEvent.change(field(form, "Line 2: Price (RM)"), { target: { value: "334.33" } });
    fireEvent.change(field(form, "Days needed"), { target: { value: "2" } });
    fireEvent.click(within(form).getByRole("button", { name: "Send Quotation" }));

    expect(
      await screen.findByText(/^Revision 1 sent: RM\s2,333\.33, Deposit RM\s700\.01, valid until .*26 Dec 2026\.$/),
    ).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/quotations").map((c) => c.body)).toEqual([
      {
        requestId: REQUEST,
        lines: [
          { description: "SunTek PPF, bonnet and bumper", priceSen: 199900 },
          { description: "Headlights", priceSen: 33433 },
        ],
        daysNeeded: 2,
      },
    ]);
    await waitFor(() => expect(within(screen.getAllByRole("article")[0]!).getByText("Sent")).toBeTruthy());
  });

  it("won't send a price it can't read", async () => {
    renderInApp(<QuotationsScreen />);
    fireEvent.click(within(await card()).getByRole("button", { name: "Write Quotation" }));
    const form = screen.getByRole("form", { name: "Quotation for Ahmad (demo)" });
    fireEvent.change(field(form, "Line 1: Item"), { target: { value: "Window film" } });
    fireEvent.change(field(form, "Line 1: Price (RM)"), { target: { value: "19.999" } });
    fireEvent.change(field(form, "Days needed"), { target: { value: "1" } });
    fireEvent.click(within(form).getByRole("button", { name: "Send Quotation" }));
    expect(await within(form).findByText("Enter a price like 1999.00")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/quotations")).toEqual([]);
  });

  it("revises from the Quotation's current lines, keeping each line's Service and translations", async () => {
    inbox([inboxRequest({ status: "quoted", quotation: summaryBody() })]);
    const film = {
      id: "0193b6c0-0000-7000-8000-000000001603",
      description: { en: "Window film", ms: "Filem tingkap", "zh-CN": "车窗膜" },
      serviceId: "0193b6c0-0000-7000-8000-000000001801",
      priceSen: 80000,
    };
    const lines = [...quotationBody().lines, film];
    backend.on("GET /api/admin/quotations/{id}", { status: 200, body: quotationBody({ lines }) });
    backend.on("POST /api/admin/quotations/{id}/revise", {
      status: 201,
      body: quotationBody({ id: REQUEST, revision: 2, totalSen: 229900, depositSen: 68970 }),
    });
    renderInApp(<QuotationsScreen />);
    const request = await card();
    expect(within(request).getByText("Sent")).toBeTruthy();
    expect(within(request).getByText(/^Revision 1 · RM\s2,333\.33 · valid until .*26 Dec 2026$/)).toBeTruthy();
    fireEvent.click(within(request).getByRole("button", { name: "Revise" }));

    const item = await screen.findByRole("textbox", { name: "Line 1: Item" });
    const form = screen.getByRole("form", { name: "Revise revision 1" });
    expect((item as HTMLInputElement).value).toBe("SunTek PPF, bonnet and bumper");
    expect((field(form, "Line 2: Price (RM)") as HTMLInputElement).value).toBe("334.33");
    expect((field(form, "Days needed") as HTMLInputElement).value).toBe("2");
    fireEvent.change(field(form, "Line 2: Price (RM)"), { target: { value: "300" } });
    fireEvent.change(field(form, "Line 1: Item"), { target: { value: "SunTek PPF, full bonnet" } });
    fireEvent.click(within(form).getByRole("button", { name: "Send revision" }));

    expect(await screen.findByText(/^Revision 2 sent: RM\s2,299\.00, Deposit RM\s689\.70/)).toBeTruthy();
    const [call] = backend.callsTo("POST /api/admin/quotations/{id}/revise");
    expect(call?.path).toBe(`/api/admin/quotations/${QUOTATION}/revise`);
    expect(call?.body).toEqual({
      lines: [
        { description: "SunTek PPF, full bonnet", priceSen: 199900 },
        { description: { en: "Headlights" }, priceSen: 30000 },
        { description: film.description, serviceId: film.serviceId, priceSen: 80000 },
      ],
      daysNeeded: 2,
    });
  });

  it("books an Inspection Visit at a start the server offers", async () => {
    backend.on("GET /api/admin/quotation-requests/{id}/inspection-visit/availability", {
      status: 200,
      body: visitStartsBody(),
    });
    backend.on("POST /api/admin/quotation-requests/{id}/inspection-visit", { status: 201, body: visitBody() });
    renderInApp(<QuotationsScreen />);
    fireEvent.click(within(await card()).getByRole("button", { name: "Book Inspection Visit" }));

    const form = screen.getByRole("form", { name: "Inspection Visit for Ahmad (demo)" });
    const times = await within(form).findByRole("radiogroup", { name: "Start time" });
    const [ask] = backend.callsTo("GET /api/admin/quotation-requests/{id}/inspection-visit/availability");
    expect(ask?.path).toBe(`/api/admin/quotation-requests/${REQUEST}/inspection-visit/availability`);
    expect(ask?.query.get("date")).toBe("2026-12-12");
    expect(
      within(times)
        .getAllByRole("radio")
        .filter((r) => !r.hasAttribute("disabled"))
        .map((r) => r.textContent),
    ).toEqual(["10:00", "11:00"]);
    fireEvent.click(within(times).getByRole("radio", { name: "11:00" }));
    fireEvent.click(within(form).getByRole("button", { name: "Book visit" }));

    expect(
      await screen.findByText("Inspection Visit BK2V8N booked for Sat, 12 Dec 2026, 11:00 in Bay G1."),
    ).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/quotation-requests/{id}/inspection-visit").map((c) => c.body)).toEqual([
      { start: myt("2026-12-12", "11:00") },
    ]);
  });

  it("moves the visit to another day", async () => {
    backend.on("GET /api/admin/quotation-requests/{id}/inspection-visit/availability", {
      status: 200,
      body: visitStartsBody({ starts: [] }),
    });
    renderInApp(<QuotationsScreen />);
    fireEvent.click(within(await card()).getByRole("button", { name: "Book Inspection Visit" }));
    const form = screen.getByRole("form", { name: "Inspection Visit for Ahmad (demo)" });
    expect(await within(form).findByText("No free 30-minute start on Sat 12 Dec.")).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Next day" }));
    await waitFor(() =>
      expect(
        backend
          .callsTo("GET /api/admin/quotation-requests/{id}/inspection-visit/availability")
          .at(-1)
          ?.query.get("date"),
      ).toBe("2026-12-13"),
    );
  });

  it.each([
    ["expired", "Expired", ["Revise"]],
    ["accepted", "Accepted", []],
    ["declined", "Declined", []],
  ])("shows a %s Quotation with only what can still be done", async (status, label, buttons) => {
    inbox([inboxRequest({ status: status === "expired" ? "quoted" : "closed", quotation: summaryBody({ status }) })]);
    renderInApp(<QuotationsScreen />);
    await screen.findByRole("radiogroup", { name: "Status" });
    // only the finished ones are folded away
    const fold = screen.queryByRole("button", { name: /^Done/ });
    expect(fold === null).toBe(status === "expired");
    if (fold) fireEvent.click(fold);
    const request = await card();
    expect(within(request).getByText(label)).toBeTruthy();
    expect(
      within(request)
        .queryAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(buttons);
  });

  it("offers a Quotation, not another visit, once a visit is booked", async () => {
    inbox([inboxRequest({ status: "inspection_booked" })]);
    renderInApp(<QuotationsScreen />);
    const request = await card();
    expect(within(request).getByText("Inspection Visit booked")).toBeTruthy();
    expect(
      within(request)
        .queryAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Write Quotation"]);
  });

  it("phrases the server's refusals", async () => {
    backend.on("POST /api/admin/quotations", problemReply("conflict", 409));
    renderInApp(<QuotationsScreen />);
    fireEvent.click(within(await card()).getByRole("button", { name: "Write Quotation" }));
    const form = screen.getByRole("form", { name: "Quotation for Ahmad (demo)" });
    fireEvent.change(field(form, "Line 1: Item"), { target: { value: "Window film" } });
    fireEvent.change(field(form, "Line 1: Price (RM)"), { target: { value: "800" } });
    fireEvent.change(field(form, "Days needed"), { target: { value: "1" } });
    fireEvent.click(within(form).getByRole("button", { name: "Send Quotation" }));
    expect(await screen.findByText("This request already has a Quotation or a visit. Refresh to see it.")).toBeTruthy();
    expect(screen.queryByText(/trace-0000/)).toBeNull();
  });

  it("says when the role can't see Quotations", async () => {
    backend.on("GET /api/admin/quotation-requests", problemReply("forbidden", 403));
    renderInApp(<QuotationsScreen />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
  });

  it("says when the inbox is empty", async () => {
    inbox([]);
    renderInApp(<QuotationsScreen />);
    expect(await screen.findByText("No Quotation Requests yet")).toBeTruthy();
  });

  it("shows a skeleton while loading, and a retry when loading fails", async () => {
    backend.on("GET /api/admin/quotation-requests", problemReply("internal", 500));
    renderInApp(<QuotationsScreen />);
    expect(screen.getByRole("status", { name: "Loading Quotation Requests" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    inbox([inboxRequest()]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await card()).toBeTruthy();
  });

  it("reads in Chinese too", async () => {
    renderInApp(<QuotationsScreen />, "zh-CN");
    expect(await screen.findByRole("heading", { level: 1, name: "报价" })).toBeTruthy();
    expect(within(await card()).getByRole("button", { name: "填写报价" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "待回复" })).toBeTruthy();
  });

  it("reads in Malay too", async () => {
    renderInApp(<QuotationsScreen />, "ms");
    expect(await screen.findByRole("region", { name: "Perlu dibalas" })).toBeTruthy();
  });
});

describe("sorting the inbox", () => {
  const rid = (n: number) => `0193b6c0-0000-7000-8000-${String(9300 + n).padStart(12, "0")}`;
  const named = (n: number, name: string, over: Record<string, unknown>) =>
    inboxRequest({ id: rid(n), customer: { id: rid(50 + n), name, phone: "+601100001001" }, ...over });
  const quoted = (status: string) => summaryBody({ status });
  const MIXED = [
    named(1, "Accepted Ali", { status: "closed", quotation: quoted("accepted") }),
    named(2, "New Nadia", { status: "open" }),
    named(3, "Sent Siti", { status: "quoted", quotation: quoted("issued") }),
    named(4, "Visit Vijay", { status: "inspection_booked" }),
    named(5, "Declined Daniel", { status: "closed", quotation: quoted("declined") }),
    named(6, "Expired Esther", { status: "quoted", quotation: quoted("expired") }),
  ];
  const names = (scope: HTMLElement) =>
    within(scope)
      .queryAllByRole("article")
      .map((a) => within(a).getByRole("heading").textContent);

  it("puts what staff can act on first, then what waits for the Customer, with Done folded away", async () => {
    inbox(MIXED);
    renderInApp(<QuotationsScreen />);
    const reply = await screen.findByRole("region", { name: "Needs a reply" });
    // an expired Quotation can still be revised, so it's staff's move
    expect(names(reply)).toEqual(["New Nadia", "Visit Vijay", "Expired Esther"]);
    const customer = screen.getByRole("region", { name: "Waiting for the Customer" });
    expect(names(customer)).toEqual(["Sent Siti"]);
    expect(reply.compareDocumentPosition(customer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const done = screen.getByRole("button", { name: "Done 2" });
    expect(done.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("heading", { name: "Accepted Ali" })).toBeNull();
    fireEvent.click(done);
    expect(screen.getByRole("heading", { name: "Accepted Ali" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Declined Daniel" })).toBeTruthy();
  });

  it("finds a request by name, phone, plate or car, finished ones too", async () => {
    inbox([
      ...MIXED,
      named(7, "Other Omar", {
        customer: { id: rid(7), name: "Other Omar", phone: "+60123456789" },
        vehicle: { id: rid(8), plate: "VFR 365", make: "BMW", model: "X5", sizeClass: "L" },
      }),
    ]);
    renderInApp(<QuotationsScreen />);
    const search = await screen.findByRole("searchbox", { name: "Name, phone, plate or car" });
    const find = (value: string) => {
      fireEvent.change(search, { target: { value } });
      return names(screen.getByRole("list", { name: "Requests found" }));
    };
    expect(find("accepted a")).toEqual(["Accepted Ali"]);
    expect(find("vfr365")).toEqual(["Other Omar"]);
    expect(find("012-345")).toEqual(["Other Omar"]);
    expect(find("bmw")).toEqual(["Other Omar"]);
    fireEvent.change(search, { target: { value: "nobody" } });
    expect(screen.getByText("No request matches")).toBeTruthy();
    fireEvent.change(search, { target: { value: "" } });
    expect(screen.getByRole("region", { name: "Needs a reply" })).toBeTruthy();
  });

  it("links an accepted Quotation to its Booking", async () => {
    inbox([named(3, "Accepted Ali", { quotation: quoted("accepted"), booking: { id: rid(9), code: "BK9F3R" } })]);
    renderInApp(<QuotationsScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Done 1" }));
    expect(screen.getByRole("link", { name: "Open Booking BK9F3R" }).getAttribute("href")).toBe(`/bookings/${rid(9)}`);
  });

  it("says when nothing needs a reply", async () => {
    inbox([MIXED[0]!, MIXED[2]!]);
    renderInApp(<QuotationsScreen />);
    const reply = await screen.findByRole("region", { name: "Needs a reply" });
    expect(within(reply).getByText("Nothing needs a reply.")).toBeTruthy();
  });

  it("shows one status at a time from the tabs, with how many each has, hiding empty ones", async () => {
    inbox(MIXED);
    renderInApp(<QuotationsScreen />);
    const tabs = await screen.findByRole("radiogroup", { name: "Status" });
    expect(
      within(tabs)
        .getAllByRole("radio")
        .map((r) => r.textContent),
    ).toEqual(["All 6", "New 1", "Inspection Visit booked 1", "Sent 1", "Expired 1", "Accepted 1", "Declined 1"]);
    fireEvent.click(within(tabs).getByRole("radio", { name: /^Accepted/ }));
    expect(screen.getAllByRole("article").map((a) => within(a).getByRole("heading").textContent)).toEqual([
      "Accepted Ali",
    ]);
    expect(screen.queryByRole("region", { name: "Needs a reply" })).toBeNull();

    fireEvent.click(within(tabs).getByRole("radio", { name: /^All/ }));
    expect(await screen.findByRole("region", { name: "Needs a reply" })).toBeTruthy();
  });

  it("shows ten of a long list at a time, with how many are left", async () => {
    const declined = Array.from({ length: 23 }, (_, i) =>
      named(10 + i, `Declined ${String(i + 1).padStart(2, "0")}`, { status: "closed", quotation: quoted("declined") }),
    );
    inbox(declined);
    renderInApp(<QuotationsScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Done 23" }));
    expect(screen.getAllByRole("article")).toHaveLength(10);
    fireEvent.click(screen.getByRole("button", { name: "Show 10 more (13 left)" }));
    expect(screen.getAllByRole("article")).toHaveLength(20);
    fireEvent.click(screen.getByRole("button", { name: "Show 3 more (3 left)" }));
    expect(screen.getAllByRole("article")).toHaveLength(23);
    expect(screen.queryByRole("button", { name: /^Show \d+ more/ })).toBeNull();
  });

  it("keeps the word on a card when writing its Quotation moves it on", async () => {
    inbox([MIXED[1]!]);
    backend.on("POST /api/admin/quotations", () => {
      inbox([named(2, "New Nadia", { status: "quoted", quotation: quoted("issued") })]);
      return { status: 201, body: quotationBody({ requestId: rid(2) }) };
    });
    renderInApp(<QuotationsScreen />);
    fireEvent.click(within(await card()).getByRole("button", { name: "Write Quotation" }));
    const form = screen.getByRole("form", { name: "Quotation for New Nadia" });
    fireEvent.change(field(form, "Line 1: Item"), { target: { value: "Window film" } });
    fireEvent.change(field(form, "Line 1: Price (RM)"), { target: { value: "800" } });
    fireEvent.change(field(form, "Days needed"), { target: { value: "1" } });
    fireEvent.click(within(form).getByRole("button", { name: "Send Quotation" }));

    const customer = await screen.findByRole("region", { name: "Waiting for the Customer" });
    expect(await within(customer).findByText(/^Revision 1 sent/)).toBeTruthy();
  });
});
