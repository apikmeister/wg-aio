// @vitest-environment jsdom
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { setTestEnv } from "./support/env";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { request, resetRequest, router } from "./support/public-request";
import type { Locale } from "./support/public-request";
import {
  BRANCHES_BODY,
  LISTING,
  LISTINGS_BODY,
  SHOWROOM,
  catalogueBody,
  clockAt,
  inReadingOrder,
  termsBody,
} from "./support/public-site";
import { renderInApp } from "./support/render";

const stubs = vi.hoisted(() => () => import("./support/public-request"));
vi.mock("next/headers", async () => (await stubs()).nextHeaders());
vi.mock("next-intl/server", async () => (await stubs()).nextIntlServer(await vi.importActual("next-intl")));
vi.mock("next-intl", async (original) => (await stubs()).nextIntl(await original()));
vi.mock("next/cache", async () => (await stubs()).nextCache());
vi.mock("next/navigation", async () => (await stubs()).nextNavigation());
vi.mock("next/font/google", async () => (await stubs()).nextFonts());

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
  // HeroUI is slow to load the first time
  await import("@/app/root/(site)/(pages)/booking-terms/page");
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

beforeEach(() => {
  backend.reset();
  resetRequest();
  vi.clearAllMocks();
  setTestEnv({ BACKEND_URL: backend.url, DEMO_MODE: "true" });
  backend.on("GET /api/public/booking-terms", { status: 200, body: termsBody() });
});

// the page as the server sends it, inside the root layout and the public pages' own
async function servedPage(page: () => Promise<ReactNode>) {
  const { default: RootLayout } = await import("@/app/layout");
  const { default: PagesLayout } = await import("@/app/root/(site)/(pages)/layout");
  const stream = await renderToReadableStream(
    await RootLayout({ children: await PagesLayout({ children: await page() }) }),
  );
  await stream.allReady;
  const doc = new DOMParser().parseFromString(await new Response(stream).text(), "text/html");
  return doc.body.textContent ?? "";
}

// the page inside the public pages' own layout, header and all
async function renderInPages(page: ReactNode, locale: Locale = "en") {
  request.locale = locale;
  const { default: PagesLayout } = await import("@/app/root/(site)/(pages)/layout");
  return renderInApp(await PagesLayout({ children: page }), locale);
}

async function renderTerms(locale: Locale = "en") {
  request.locale = locale;
  const { default: BookingTermsPage } = await import("@/app/root/(site)/(pages)/booking-terms/page");
  return renderInPages(await BookingTermsPage(), locale);
}

const header = () => screen.getByRole("banner");

describe("the smaller public pages' header", () => {
  it("leads to the home page and its sections, and offers the language, the theme and Book", async () => {
    await renderTerms();
    expect(within(header()).getByRole("link", { name: "WG Detailing" }).getAttribute("href")).toBe("/");
    const nav = within(header()).getByRole("navigation", { name: "Main" });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["Prices", "/#prices"],
      ["Cars for sale", "/cars"],
      ["Branches", "/#branches"],
    ]);
    expect(within(header()).getByRole("button", { name: /Language/ })).toBeTruthy();
    expect(within(header()).getByRole("button", { name: /^Theme: / })).toBeTruthy();

    fireEvent.click(within(header()).getByRole("button", { name: "Book" }));
    const dialog = await screen.findByRole("dialog", { name: "Continue in WG Club" });
    expect(within(dialog).getByRole("link", { name: "Continue to WG Club" }).getAttribute("href")).toBe(
      "/to-club?next=%2Fbook",
    );
  });

  describe("with an estimate kept from the home page", () => {
    beforeEach(() => {
      backend.on("GET /api/public/catalogue", { status: 200, body: catalogueBody() });
      sessionStorage.setItem(
        "wg.estimate",
        JSON.stringify({ size: "L", step: "seal", polish: {}, extras: ["leather_cleaning"] }),
      );
    });
    afterEach(() => sessionStorage.clear());

    const openFrom = async (name: string) => {
      fireEvent.click(within(header()).getByRole("button", { name }));
      return screen.findByRole("dialog", { name: "Continue in WG Club" });
    };

    it("carries the picks and says the Deposit", async () => {
      await renderTerms();
      const dialog = await openFrom("Book");
      const carried = within(dialog).getByRole("group", { name: "Carried over · Large" });
      expect(within(carried).getByText("Leather seats")).toBeTruthy();
      expect(within(carried).getByText(/^Estimate RM /)).toBeTruthy();
      expect(within(carried).getByRole("link", { name: "Change size" }).getAttribute("href")).toBe("/#size");
      expect(within(dialog).getByText(/^Bookings of RM 300 or more take a RM 100 Deposit\./)).toBeTruthy();
      const href = within(dialog).getByRole("link", { name: "Continue to WG Club" }).getAttribute("href")!;
      expect(new URLSearchParams(href.split("?")[1]).get("next")).toBe(
        "/book?size=L&services=premium_car_wash%2Chydro_sealant%2Cleather_cleaning",
      );
    });

    it("links straight to WG Club with Demo Mode off", async () => {
      setTestEnv({ BACKEND_URL: backend.url, DEMO_MODE: "false" });
      await renderTerms();
      const dialog = await openFrom("Book");
      expect(within(dialog).getByRole("link", { name: "Continue to WG Club" }).getAttribute("href")).toBe(
        "http://club.localhost:3000/book?size=L&services=premium_car_wash%2Chydro_sealant%2Cleather_cleaning",
      );
    });
  });

  it("folds the sections into a menu on a phone, with the language", async () => {
    await renderTerms();
    fireEvent.click(within(header()).getByRole("button", { name: "Menu" }));
    const menu = screen.getByRole("navigation", { name: "Menu" });
    expect(within(menu).getByRole("link", { name: "Prices" }).getAttribute("href")).toBe("/#prices");
    expect(within(menu).getByRole("button", { name: /Language/ })).toBeTruthy();
  });

  it.each([
    ["ms", "Harga", "Tempah"],
    ["zh-CN", "价格", "预约"],
  ] as const)("reads in %s", async (locale, prices, book) => {
    await renderTerms(locale);
    expect(within(header()).getByRole("link", { name: prices }).getAttribute("href")).toBe("/#prices");
    expect(within(header()).getByRole("button", { name: book })).toBeTruthy();
  });
});

describe("the Booking Terms page", () => {
  it("ends with the way on: the prices, then booking in WG Club", async () => {
    await renderTerms();
    const main = screen.getByRole("main");
    expect(within(main).getByRole("link", { name: "See prices" }).getAttribute("href")).toBe("/#prices");
    const last = [...main.querySelectorAll("a, button")].slice(-2).map((el) => el.textContent);
    expect(last).toEqual(["See prices", "Book in WG Club"]);

    fireEvent.click(within(main).getByRole("button", { name: "Book in WG Club" }));
    expect(await screen.findByRole("dialog", { name: "Continue in WG Club" })).toBeTruthy();
  });

  it.each([
    ["ms", "Lihat harga", "Tempah dalam WG Club"],
    ["zh-CN", "查看价格", "在 WG Club 预约"],
  ] as const)("names the way on in %s", async (locale, seePrices, book) => {
    await renderTerms(locale);
    const main = screen.getByRole("main");
    expect(within(main).getByRole("link", { name: seePrices })).toBeTruthy();
    expect(within(main).getByRole("button", { name: book })).toBeTruthy();
  });

  it("shows the version in force in the reader's language", async () => {
    await renderTerms();
    expect(screen.getByRole("heading", { level: 1, name: "Booking Terms" })).toBeTruthy();
    expect(screen.getByText("Version 2 · in force since 1 Dec 2026")).toBeTruthy();
    // the rules first, in the site's own words, then the Owner's text
    const main = screen.getByRole("main");
    const rules = [...main.querySelectorAll("dt")].map((dt) => [
      dt.textContent,
      dt.nextElementSibling?.textContent?.replace(/\s+/g, " "),
    ]);
    expect(rules).toEqual([
      [
        "How much",
        "A RM 100 Deposit holds your time on Bookings of RM 300 or more. The rest is paid when you collect your car.",
      ],
      ["Paying it", "Pay it online within 15 minutes of booking, or the time is let go."],
      [
        "Cancelling or changing",
        "Cancel or change at least 24 hours before and the Deposit is refunded. Later than that, it's kept.",
      ],
      ["If you don't come", "The Deposit is kept."],
    ]);
    expect(screen.getByRole("heading", { level: 2, name: "The Booking Terms in full" })).toBeTruthy();
    expect(
      screen.getByText("Your Deposit is refunded if you cancel or reschedule at least 24 hours before your slot."),
    ).toBeTruthy();
    expect(screen.getByText("An unpaid Deposit releases the slot after 15 minutes.")).toBeTruthy();
  });

  it("passes the visitor's Demo Mode access on and nothing else from their cookies", async () => {
    request.cookies = { "__Host-wg_access": "aaaaaaaaaaaaaaaaaaaaaaaa", "__Host-wg_session": "ssssssssssssssssssss" };
    await renderTerms();
    const [read] = backend.callsTo("GET /api/public/booking-terms");
    expect(read?.headers.cookie).toBe("__Host-wg_access=aaaaaaaaaaaaaaaaaaaaaaaa");
  });

  it.each([
    ["ms", "Terma Tempahan", "Versi 2 · berkuat kuasa sejak 1 Dis 2026", /^Deposit anda dipulangkan/],
    ["zh-CN", "预约条款", "第 2 版 · 自 2026年12月1日 起生效", /^如在预约时间至少 24 小时前取消或改期/],
  ] as const)("reads in %s", async (locale, title, version, body) => {
    await renderTerms(locale);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(screen.getByText(version)).toBeTruthy();
    expect(screen.getByText(body)).toBeTruthy();
  });

  it("falls back to English where the terms aren't written in the reader's language", async () => {
    backend.on("GET /api/public/booking-terms", { status: 200, body: termsBody({ "zh-CN": undefined }) });
    await renderTerms("zh-CN");
    expect(screen.getByText(/^Your Deposit is refunded/)).toBeTruthy();
  });

  it("says so when no Booking Terms are published yet", async () => {
    backend.on("GET /api/public/booking-terms", problemReply("not-found", 404));
    await renderTerms();
    expect(screen.getByText("No Booking Terms published yet")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(within(screen.getByRole("main")).getByRole("link", { name: "See prices" })).toBeTruthy();
  });

  it("shows the problem with its trace and a retry when the terms can't be read", async () => {
    backend.on("GET /api/public/booking-terms", problemReply("internal", 500));
    await renderTerms();
    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("Something went wrong on our side.")).toBeTruthy();
    expect(within(alert).getByText("Trace ID: trace-0000")).toBeTruthy();
    within(alert).getByRole("button", { name: "Try again" }).click();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("carries the Demo banner and the credit line", async () => {
    const { default: BookingTermsPage } = await import("@/app/root/(site)/(pages)/booking-terms/page");
    const text = await servedPage(BookingTermsPage);
    expect(text).toContain("Version 2");
    expect(text).toContain("Demo. Every name, phone number and booking here is made up.");
    expect(text).toContain("Concept prototype by Fiqvis, not an official Wheelersgate system");
  });
});

describe("the smaller public pages' loading screen", () => {
  it("is a heading and a few lines of text, not the home page's hero and price bay", async () => {
    const { default: Loading } = await import("@/app/root/(site)/(pages)/loading");
    const { container } = renderInApp(<Loading />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(container.querySelector(".wg-dark")).toBeNull();
  });
});

// the backend's one-car read: published cars only, so a draft or unknown id is a 404
const listingsById = () =>
  backend.on("GET /api/public/listings/{id}", (call) => {
    const car = LISTINGS_BODY.listings.find((l) => call.path.endsWith(`/${l.id}`));
    return car ? { status: 200, body: car } : problemReply("not-found", 404);
  });

const listingRoute = async (id: string) => {
  const { default: ListingRoute } = await import("@/app/root/(site)/(pages)/cars/[id]/page");
  return ListingRoute({ params: Promise.resolve({ id }) });
};

async function renderListing(id: string, locale: Locale = "en") {
  request.locale = locale;
  request.path = `/cars/${id}`;
  return renderInPages(await listingRoute(id), locale);
}

function fillIn(form: HTMLElement) {
  fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "Aisyah" } });
  fireEvent.change(within(form).getByRole("textbox", { name: "Mobile number" }), {
    target: { value: "011-0000 1234" },
  });
}

const DRAFT = "0193b6c0-0000-7000-8000-000000008999";

describe("the Listing page", () => {
  beforeEach(listingsById);

  it("shows the car's status, title, photo, price, details and the Enquiry form", async () => {
    await renderListing(LISTING.c200);
    expect(screen.getByRole("heading", { level: 1, name: "2021 Mercedes-Benz C200 Avantgarde" })).toBeTruthy();
    expect(screen.getByText("Available")).toBeTruthy();
    const photo = screen.getByRole("img", { name: "Photo 1 of 1" });
    expect(photo.getAttribute("src")).toBe(
      `/api/public/listings/${LISTING.c200}/photos/0193b6c0-0000-7000-8000-000000008101`,
    );
    expect(screen.getByText("RM 168,800")).toBeTruthy();
    expect(screen.getAllByText("38,000 km").length).toBeGreaterThan(0);
    expect(screen.getByText("Sedan")).toBeTruthy();
    expect(screen.getByText("Obsidian Black")).toBeTruthy();
    expect(screen.getAllByText("Automatic").length).toBeGreaterThan(0);
    expect(screen.getByText("Buyers join WG Club with Points and a Ceramic Coating Voucher.")).toBeTruthy();
    expect(screen.getByRole("form", { name: "Ask us to WhatsApp you" })).toBeTruthy();
  });

  it("puts WhatsApp, Call and the showroom's address with Directions under the price, in the reader's language", async () => {
    const c200 = LISTINGS_BODY.listings.find((l) => l.id === LISTING.c200)!;
    const mapUrl = "https://maps.example.test/wg-automotives";
    backend.on("GET /api/public/listings/{id}", { status: 200, body: { ...c200, showroom: { ...SHOWROOM, mapUrl } } });
    await renderListing(LISTING.c200, "zh-CN");
    const main = screen.getByRole("main");
    const link = (name: string) => within(main).getByRole("link", { name });

    const message = `您好，Wheelersgate Automotives，我对这辆 2021 Mercedes-Benz C200 Avantgarde 感兴趣：http://localhost:3000/cars/${LISTING.c200}`;
    expect(link("WhatsApp 咨询这辆车").getAttribute("href")).toBe(
      `https://wa.me/601100009001?text=${encodeURIComponent(message)}`,
    );
    expect(link("致电").getAttribute("href")).toBe("tel:+601100009001");
    expect(within(main).getByText("哥打白沙罗 Jalan Contoh 7/1 第1号")).toBeTruthy();
    expect(link("导航").getAttribute("href")).toBe(mapUrl);
    expect(
      inReadingOrder([
        within(main).getByText(/^RM\s168,800$/),
        link("WhatsApp 咨询这辆车"),
        link("导航"),
        within(main).getByRole("form"),
      ]),
    ).toBe(true);
  });

  it("puts them there in English too, with a Maps search for the address when no map link is saved", async () => {
    await renderListing(LISTING.c200);
    const main = screen.getByRole("main");
    const link = (name: string) => within(main).getByRole("link", { name });

    const message = `Hi Wheelersgate Automotives, I'm interested in the 2021 Mercedes-Benz C200 Avantgarde: http://localhost:3000/cars/${LISTING.c200}`;
    expect(link("WhatsApp about this car").getAttribute("href")).toBe(
      `https://wa.me/601100009001?text=${encodeURIComponent(message)}`,
    );
    expect(link("Call").getAttribute("href")).toBe("tel:+601100009001");
    expect(within(main).getByText("1, Jalan Contoh 7/1, Kota Damansara")).toBeTruthy();
    expect(link("Directions").getAttribute("href")).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent("1, Jalan Contoh 7/1, Kota Damansara")}`,
    );
    for (const name of ["WhatsApp about this car", "Call", "Directions"]) {
      expect(link(name).className).toMatch(/\bmin-h-11\b/);
    }
    expect(
      inReadingOrder([
        within(main).getByText("RM 168,800"),
        link("WhatsApp about this car"),
        link("Call"),
        link("Directions"),
        within(main).getAllByText("Mileage")[0]!,
        within(main).getByRole("form", { name: "Ask us to WhatsApp you" }),
      ]),
    ).toBe(true);
  });

  it("keeps only the Enquiry form on the page when the showroom has no phone and address yet", async () => {
    const civic = LISTINGS_BODY.listings.find((l) => l.id === LISTING.civic)!;
    backend.on("GET /api/public/listings/{id}", { status: 200, body: { ...civic, showroom: null } });
    await renderListing(LISTING.civic);
    const main = screen.getByRole("main");
    expect(within(main).queryByRole("link", { name: "WhatsApp about this car" })).toBeNull();
    expect(within(main).queryByRole("link", { name: "Call" })).toBeNull();
    expect(within(main).queryByRole("link", { name: "Directions" })).toBeNull();
    expect(within(main).getByRole("form", { name: "Ask us to WhatsApp you" })).toBeTruthy();
  });

  it("marks a missing photo with a slim strip, so the price and WhatsApp come straight after the title", async () => {
    await renderListing(LISTING.civic);
    const main = screen.getByRole("main");
    const strip = within(main).getByRole("img", { name: "WG photo: this car, photo to come" });
    expect(strip.className).not.toMatch(/aspect-/);
    expect(
      inReadingOrder([
        within(main).getByRole("heading", { level: 1 }),
        strip,
        within(main).getByText("RM 118,000"),
        within(main).getByRole("link", { name: "WhatsApp about this car" }),
        within(main).getAllByText("Mileage")[0]!,
      ]),
    ).toBe(true);
  });

  it("keeps the price and WhatsApp at the foot of a phone screen once the ones by the price scroll away", async () => {
    const watched = new Map<Element, (e: Partial<IntersectionObserverEntry>[]) => void>();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private report: (e: Partial<IntersectionObserverEntry>[]) => void) {}
        observe(el: Element) {
          watched.set(el, this.report);
        }
        disconnect() {}
      },
    );
    try {
      await renderListing(LISTING.civic);
      const main = screen.getByRole("main");
      const whatsapp = () => within(main).getAllByRole("link", { name: "WhatsApp about this car" });
      expect(whatsapp()).toHaveLength(1);
      const [actions, end] = [...watched.keys()];
      const report = (el: Element, isIntersecting: boolean) =>
        act(() => watched.get(el)!([{ isIntersecting, target: el }]));

      report(actions!, false);
      report(end!, false);
      const [, inBar] = whatsapp();
      const bar = inBar!.closest(".fixed")!;
      expect(bar.className).toMatch(/\bmd:hidden\b/);
      expect(bar.className).toMatch(/safe-area-inset-bottom/);
      expect(within(bar as HTMLElement).getByText("RM 118,000")).toBeTruthy();
      expect(inBar!.getAttribute("href")).toBe(whatsapp()[0]!.getAttribute("href"));

      // it steps aside at the end of the page, where the form is
      report(end!, true);
      expect(whatsapp()).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("leads back to all the cars for sale with a full tap target, under a header with no detailing Book", async () => {
    await renderListing(LISTING.civic);
    const back = within(screen.getByRole("main")).getByRole("link", { name: "All cars for sale" });
    expect(back.getAttribute("href")).toBe("/cars");
    expect(back.textContent).toMatch(/^←\sAll cars for sale$/);
    expect(back.className).toMatch(/\bmin-h-11\b/);
    expect(within(header()).getByRole("link", { name: "Wheelersgate Automotives" })).toBeTruthy();
    expect(within(header()).queryByRole("button", { name: "Book" })).toBeNull();
  });

  it("sends an Enquiry, checking the name and number first and leaving the rest to the server", async () => {
    backend.on("POST /api/public/enquiries", { status: 201, body: { name: "Aisyah" } });
    await renderListing(LISTING.civic);
    const form = screen.getByRole("form", { name: "Ask us to WhatsApp you" });
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));
    expect(await within(form).findByText("Enter your name so the sales team knows who to ask for.")).toBeTruthy();
    expect(document.activeElement).toBe(within(form).getByRole("textbox", { name: "Name" }));
    expect(backend.callsTo("POST /api/public/enquiries")).toHaveLength(0);

    fillIn(form);
    fireEvent.click(within(form).getByRole("checkbox", { name: "I'd like a test drive" }));
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Thanks, Aisyah. Wheelersgate Automotives will reply on WhatsApp.")).toBeTruthy();
    expect(backend.callsTo("POST /api/public/enquiries").map((c) => c.body)).toEqual([
      { listingId: LISTING.civic, name: "Aisyah", phone: "011-0000 1234", wantsTestDrive: true },
    ]);
  });

  it("sends no test-drive request unless it's ticked", async () => {
    backend.on("POST /api/public/enquiries", { status: 201, body: { name: "Aisyah" } });
    await renderListing(LISTING.civic);
    const form = screen.getByRole("form", { name: "Ask us to WhatsApp you" });
    fillIn(form);
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Thanks, Aisyah. Wheelersgate Automotives will reply on WhatsApp.")).toBeTruthy();
    expect(backend.callsTo("POST /api/public/enquiries").map((c) => c.body)).toEqual([
      { listingId: LISTING.civic, name: "Aisyah", phone: "011-0000 1234", wantsTestDrive: false },
    ]);
  });

  it("shows the server's answer when it refuses the number", async () => {
    backend.on("POST /api/public/enquiries", problemReply("invalid-phone", 422));
    await renderListing(LISTING.civic);
    const form = screen.getByRole("form", { name: "Ask us to WhatsApp you" });
    fillIn(form);
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));
    expect(await within(form).findByText("Enter a Malaysian mobile number, like 011-0000 1001.")).toBeTruthy();
  });

  it("has no Enquiry form for a sold car", async () => {
    await renderListing(LISTING.alphard);
    expect(screen.getByRole("heading", { level: 1, name: "2021 Toyota Alphard 2.5 SC" })).toBeTruthy();
    expect(screen.getByText("Sold")).toBeTruthy();
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByRole("link", { name: "WhatsApp about this car" })).toBeNull();
  });

  it("is not found for a draft or unknown Listing", async () => {
    await expect(listingRoute(DRAFT)).rejects.toThrow("not found");
    expect(backend.callsTo("GET /api/public/listings/{id}")).toHaveLength(1);
  });

  it("is not found, without asking the backend, when the address isn't a Listing id", async () => {
    await expect(listingRoute("not-a-car")).rejects.toThrow("not found");
    expect(backend.calls).toHaveLength(0);
  });

  it("passes the visitor's Demo Mode access on and nothing else from their cookies", async () => {
    request.cookies = { "__Host-wg_access": "aaaaaaaaaaaaaaaaaaaaaaaa", "__Host-wg_session": "ssssssssssssssssssss" };
    await renderListing(LISTING.civic);
    const [read] = backend.callsTo("GET /api/public/listings/{id}");
    expect(read?.headers.cookie).toBe("__Host-wg_access=aaaaaaaaaaaaaaaaaaaaaaaa");
  });

  it("shows the problem with its trace and a retry when the car can't be read", async () => {
    backend.on("GET /api/public/listings/{id}", problemReply("internal", 500));
    await renderListing(LISTING.civic);
    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("Something went wrong on our side.")).toBeTruthy();
    expect(within(alert).getByText("Trace ID: trace-0000")).toBeTruthy();
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(router.refresh).toHaveBeenCalled();
  });

  it.each([
    [
      "ms",
      "Ada",
      "Pembeli menyertai WG Club dengan Mata dan Baucar Salutan Seramik.",
      "Minta kami WhatsApp anda",
      "Semua kereta untuk dijual",
    ],
    ["zh-CN", "在售", "购车客户可加入 WG Club，获得积分和一张陶瓷镀膜券。", "让我们用 WhatsApp 联系您", "全部在售车辆"],
  ] as const)("reads in %s", async (locale, status, buyers, ask, back) => {
    await renderListing(LISTING.civic, locale);
    expect(screen.getByRole("heading", { level: 1, name: "2022 Honda Civic 1.5 RS" })).toBeTruthy();
    expect(screen.getByText(status)).toBeTruthy();
    expect(screen.getByText(buyers)).toBeTruthy();
    expect(screen.getByRole("form", { name: ask })).toBeTruthy();
    expect(screen.getByRole("link", { name: back }).getAttribute("href")).toBe("/cars");
  });

  it("carries the Demo banner and the credit line", async () => {
    const text = await servedPage(() => listingRoute(LISTING.civic));
    expect(text).toContain("2022 Honda Civic 1.5 RS");
    expect(text).toContain("Demo. Every name, phone number and booking here is made up.");
    expect(text).toContain("Concept prototype by Fiqvis, not an official Wheelersgate system");
  });

  it("loads behind a skeleton shaped like the car", async () => {
    const { default: Loading } = await import("@/app/root/(site)/(pages)/cars/[id]/loading");
    renderInApp(<Loading />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
  });
});

async function renderCars(query: Record<string, string> = {}, locale: Locale = "en") {
  request.locale = locale;
  request.path = "/cars";
  window.history.replaceState(null, "", "/cars");
  backend.on("GET /api/public/listings", { status: 200, body: LISTINGS_BODY });
  const { default: CarsRoute } = await import("@/app/root/(site)/(pages)/cars/page");
  return renderInPages(await CarsRoute({ searchParams: Promise.resolve(query) }), locale);
}

const carTitles = () =>
  within(screen.getByRole("list", { name: "Cars" }))
    .getAllByRole("listitem")
    .map((c) => within(c).getByRole("link").textContent);

describe("the cars for sale page", () => {
  it("lists the Available cars, cheapest first, under the Wheelersgate Automotives header", async () => {
    await renderCars();
    expect(screen.getByRole("heading", { level: 1, name: "Cars for sale" })).toBeTruthy();
    expect(screen.getByText("4 cars at Wheelersgate Automotives, Kota Damansara")).toBeTruthy();
    expect(carTitles()).toEqual([
      "2022 Honda Civic 1.5 RS",
      "2023 Honda HR-V 1.5 V",
      "2021 Mercedes-Benz C200 Avantgarde",
      "2023 Porsche Macan T",
    ]);
    expect(within(header()).getByRole("link", { name: "Wheelersgate Automotives" }).getAttribute("href")).toBe("/cars");
    expect(within(header()).queryByRole("button", { name: "Book" })).toBeNull();
    expect(screen.getByRole("main").className).toMatch(/\bmax-w-6xl\b/);
  });

  it.each([
    [{ make: "Honda" }, ["2022 Honda Civic 1.5 RS", "2023 Honda HR-V 1.5 V"]],
    [{ body: "suv" }, ["2023 Honda HR-V 1.5 V", "2023 Porsche Macan T"]],
    [{ price: "over200" }, ["2023 Porsche Macan T"]],
    [{ price: "under100" }, null],
    [{ status: "sold" }, ["2021 Toyota Alphard 2.5 SC"]],
    [
      { status: "all", sort: "priceHigh" },
      [
        "2023 Porsche Macan T",
        "2021 Toyota Alphard 2.5 SC",
        "2021 Mercedes-Benz C200 Avantgarde",
        "2023 Honda HR-V 1.5 V",
        "2022 Honda Civic 1.5 RS",
      ],
    ],
    [
      { sort: "mileage" },
      [
        "2023 Porsche Macan T",
        "2023 Honda HR-V 1.5 V",
        "2021 Mercedes-Benz C200 Avantgarde",
        "2022 Honda Civic 1.5 RS",
      ],
    ],
    [
      { body: "tank", sort: "cheapest", status: "gone" },
      [
        "2022 Honda Civic 1.5 RS",
        "2023 Honda HR-V 1.5 V",
        "2021 Mercedes-Benz C200 Avantgarde",
        "2023 Porsche Macan T",
      ],
    ],
  ] as const)("starts from the filters in the link %j", async (query, titles) => {
    await renderCars(query);
    if (titles) expect(carTitles()).toEqual(titles);
    else expect(screen.getByText("No cars match")).toBeTruthy();
  });

  it("keeps each pick in the link, so a filtered list can be shared", async () => {
    await renderCars();
    fireEvent.click(screen.getByRole("radio", { name: "All" }));
    expect(carTitles()).toHaveLength(5);
    expect(window.location.search).toBe("?status=all");

    fireEvent.click(screen.getByRole("button", { name: /All makes/ }));
    fireEvent.click(await screen.findByRole("option", { name: "Porsche" }));
    await waitFor(() => expect(carTitles()).toEqual(["2023 Porsche Macan T"]));
    expect(window.location.search).toBe("?status=all&make=Porsche");
    expect(backend.calls.filter((c) => c.path === "/api/public/listings")).toHaveLength(1);
  });

  it("says so when nothing matches, and clears the filters", async () => {
    await renderCars({ make: "Honda", price: "over200" });
    expect(screen.getByText("No cars match")).toBeTruthy();
    expect(screen.getByText("No cars at Wheelersgate Automotives, Kota Damansara")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(carTitles()).toHaveLength(4);
    expect(window.location.search).toBe("");
  });

  it("shows the problem with a retry when the cars can't be read", async () => {
    request.path = "/cars";
    backend.on("GET /api/public/listings", problemReply("internal", 500));
    const { default: CarsRoute } = await import("@/app/root/(site)/(pages)/cars/page");
    await renderInPages(await CarsRoute({ searchParams: Promise.resolve({}) }));
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Try again" }));
    expect(router.refresh).toHaveBeenCalled();
  });

  it("reads in Malay and Chinese", async () => {
    await renderCars({}, "ms");
    expect(screen.getByText("4 kereta di Wheelersgate Automotives, Kota Damansara")).toBeTruthy();
  });

  it("loads behind a skeleton shaped like the list", async () => {
    const { default: Loading } = await import("@/app/root/(site)/(pages)/cars/loading");
    renderInApp(<Loading />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
  });
});

describe("a car's full details", () => {
  beforeEach(listingsById);
  const main = () => screen.getByRole("main");
  const group = (name: string) =>
    within(main()).getByRole("heading", { level: 3, name }).nextElementSibling as HTMLElement;
  const rows = (name: string) =>
    [...group(name).querySelectorAll("div")].map((r) => [
      r.querySelector("dt")!.textContent,
      r.querySelector("dd")!.textContent,
    ]);

  it("lays out every spec given, in groups, and leaves out what isn't", async () => {
    await renderListing(LISTING.macan);
    expect(within(main()).getByText("Recond · Registered 2024")).toBeTruthy();
    // the ones above aren't said twice
    for (const fact of ["12,000 km", "1,984 cc", "Automatic, 7-speed", "Petrol"]) {
      expect(within(main()).getAllByText(fact)).toHaveLength(1);
    }
    expect(rows("Car")).toEqual([
      ["Make", "Porsche"],
      ["Model", "Macan T"],
      ["Variant", "T"],
      ["Year made", "2023"],
      ["Registered", "2024"],
      ["Condition", "Recond"],
      ["Imported from", "Japan"],
      ["Auction grade", "4.5"],
    ]);
    expect(rows("Engine and drive")).toEqual([
      ["Power", "265 hp"],
      ["Drive", "All-wheel"],
    ]);
    expect(rows("Body")).toEqual([
      ["Body", "SUV"],
      ["Colour", "Obsidian Black"],
      ["Seats", "5"],
      ["Doors", "5"],
    ]);
    expect(rows("History")).toEqual([
      ["Previous owners", "None"],
      ["Service record", "Full, at the dealer"],
      ["Warranty", "Until Dec 2027"],
    ]);
  });

  it("shows only make, model, year and condition for a car with nothing else given", async () => {
    await renderListing(LISTING.civic);
    expect(rows("Car")).toEqual([
      ["Make", "Honda"],
      ["Model", "Civic 1.5 RS"],
      ["Year made", "2022"],
      ["Condition", "Used"],
    ]);
    expect(within(main()).queryByRole("heading", { name: "Engine and drive" })).toBeNull();
    expect(within(main()).queryByRole("heading", { name: "Features" })).toBeNull();
  });

  it("lists the first eight features, then the rest and anything else on request", async () => {
    await renderListing(LISTING.macan);
    const features = () => within(main()).getByRole("region", { name: "Features" });
    expect(within(features()).getAllByRole("listitem")).toHaveLength(8);
    fireEvent.click(within(features()).getByRole("button", { name: "Show all 10 features" }));
    expect(
      within(features())
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toContain("Power tailgate");
    expect(within(features()).getByText("Sport Chrono package")).toBeTruthy();
  });

  it("shows what Sales wrote about the car, in the reader's language", async () => {
    await renderListing(LISTING.macan, "ms");
    expect(within(main()).getByRole("region", { name: "Tentang kereta ini" }).textContent).toContain(
      "2023 Porsche Macan T, seorang pemilik.",
    );
  });

  it("estimates the monthly payment from the showroom's starting point, and lets the buyer change it", async () => {
    await renderListing(LISTING.c200);
    // RM168,800, 10% down, 3% flat over 9 years
    expect(within(main()).getByText("About RM 1,787 a month")).toBeTruthy();
    expect(within(main()).getByText(/9 years, 10% down, 3% flat/)).toBeTruthy();

    fireEvent.click(within(main()).getByRole("button", { name: "Change" }));
    fireEvent.change(within(main()).getByRole("slider", { name: "Down payment" }), { target: { value: "30" } });
    fireEvent.change(within(main()).getByRole("slider", { name: "Loan period" }), { target: { value: "5" } });
    fireEvent.change(within(main()).getByRole("textbox", { name: "Interest rate (flat, a year)" }), {
      target: { value: "2.5" },
    });
    // RM118,160 loan, plus 2.5% x 5 years, over 60 months
    expect(within(main()).getAllByText("About RM 2,216 a month").length).toBeGreaterThan(0);
    expect(within(main()).getByText("Loan of RM 118,160")).toBeTruthy();
    expect(
      within(main()).getByText(
        "An estimate only, not a loan offer. Sales can work out the real figures with your bank.",
      ),
    ).toBeTruthy();
  });

  it("gives no estimate for a sold car", async () => {
    await renderListing(LISTING.alphard);
    expect(within(main()).queryByText(/a month$/)).toBeNull();
  });

  it("shows every photo, one at a time, with a thumbnail for each", async () => {
    await renderListing(LISTING.macan);
    const gallery = within(main()).getByRole("region", { name: "Photos" });
    expect(within(gallery).getAllByRole("img", { name: /^Photo \d of 3$/ })).toHaveLength(3);
    const thumbs = within(gallery).getAllByRole("button", { name: /^Photo \d of 3$/ });
    expect(thumbs.map((b) => b.getAttribute("aria-current"))).toEqual(["true", "false", "false"]);
    fireEvent.click(thumbs[2]!);
    expect(thumbs.map((b) => b.getAttribute("aria-current"))).toEqual(["false", "false", "true"]);
    expect(within(gallery).getByText("3 / 3")).toBeTruthy();
  });
});

const storyClock = () => backend.on("GET /api/public/clock", { status: 200, body: clockAt("2026-12-12", "10:00") });
const cardOf = (title: string) => screen.getByRole("link", { name: title }).closest("article") as HTMLElement;

describe("new arrivals, price drops and similar cars", () => {
  beforeEach(() => {
    listingsById();
    backend.on("GET /api/public/listings", { status: 200, body: LISTINGS_BODY });
    window.localStorage.clear();
  });

  it("marks a car listed in the last two weeks, and a recent price drop with the old price, by the Demo Clock", async () => {
    storyClock();
    await renderCars();
    expect(within(cardOf("2023 Honda HR-V 1.5 V")).getByText("New arrival")).toBeTruthy();
    const macan = cardOf("2023 Porsche Macan T");
    expect(within(macan).getByText("Price dropped")).toBeTruthy();
    expect(within(macan).getByText("RM 440,000").closest("s")).toBeTruthy();
    expect(within(macan).getByText("Was")).toBeTruthy();
    expect(within(cardOf("2021 Mercedes-Benz C200 Avantgarde")).queryByText(/New arrival|Price dropped/)).toBeNull();
  });

  it("shows no badges when the clock can't be read", async () => {
    await renderCars();
    expect(screen.queryByText(/New arrival|Price dropped/)).toBeNull();
    expect(screen.queryByText("RM 440,000")).toBeNull();
  });

  it("sorts the newest listings first", async () => {
    await renderCars({ sort: "newest" });
    expect(carTitles()[0]).toBe("2023 Honda HR-V 1.5 V");
  });

  it("says how much a car's price dropped on its page", async () => {
    storyClock();
    await renderListing(LISTING.macan);
    const main = screen.getByRole("main");
    expect(within(main).getAllByText("Price dropped").length).toBeGreaterThan(0);
    expect(within(main).getByText("RM 20,000 off")).toBeTruthy();
  });

  it("ends a car's page with similar cars still for sale, ones about as dear first", async () => {
    await renderListing(LISTING.c200);
    const similar = screen.getByRole("region", { name: "Similar cars" });
    expect(
      within(similar)
        .getAllByRole("heading", { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(["2022 Honda Civic 1.5 RS", "2023 Honda HR-V 1.5 V", "2023 Porsche Macan T"]);
  });

  it("offers similar cars still for sale on a sold car's page", async () => {
    await renderListing(LISTING.alphard);
    expect(screen.getByRole("region", { name: "Similar cars still for sale" })).toBeTruthy();
  });

  it("has a share preview with the car's photo, name, price and details", async () => {
    const { generateMetadata } = await import("@/app/root/(site)/(pages)/cars/[id]/page");
    request.locale = "en";
    const meta = await generateMetadata({ params: Promise.resolve({ id: LISTING.c200 }) });
    expect(meta.openGraph).toMatchObject({
      title: "2021 Mercedes-Benz C200 Avantgarde · RM 168,800",
      description: "38,000 km · Automatic · Wheelersgate Automotives",
      url: expect.stringMatching(new RegExp(`/cars/${LISTING.c200}$`)),
      images: [{ url: expect.stringMatching(new RegExp(`^https?://.+/api/public/listings/${LISTING.c200}/photos/`)) }],
    });
    expect(meta.twitter).toMatchObject({ card: "summary_large_image" });
  });
});

async function renderSaved(saved: string[], locale: Locale = "en") {
  window.localStorage.setItem("wg_saved_cars", JSON.stringify(saved));
  request.locale = locale;
  request.path = "/cars/saved";
  backend.on("GET /api/public/listings", { status: 200, body: LISTINGS_BODY });
  const { default: SavedRoute } = await import("@/app/root/(site)/(pages)/cars/saved/page");
  return renderInPages(await SavedRoute(), locale);
}

describe("saved cars", () => {
  beforeEach(() => {
    listingsById();
    window.localStorage.clear();
  });

  it("saves a car with the heart, on this phone only, and leads to the saved cars", async () => {
    await renderCars();
    const heart = within(cardOf("2021 Mercedes-Benz C200 Avantgarde")).getByRole("button", {
      name: "Save 2021 Mercedes-Benz C200 Avantgarde",
    });
    expect(heart.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByRole("link", { name: /saved car/ })).toBeNull();
    fireEvent.click(heart);
    expect(heart.getAttribute("aria-pressed")).toBe("true");
    expect(JSON.parse(window.localStorage.getItem("wg_saved_cars")!)).toEqual([LISTING.c200]);
    expect(screen.getByRole("link", { name: "1 saved car" }).getAttribute("href")).toBe("/cars/saved");
    fireEvent.click(heart);
    expect(window.localStorage.getItem("wg_saved_cars")).toBe("[]");
  });

  it("saves a car from its own page too", async () => {
    await renderListing(LISTING.macan);
    const save = screen.getByRole("button", { name: "Save" });
    fireEvent.click(save);
    expect(screen.getByRole("button", { name: "Saved" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("link", { name: "1 saved car" })).toBeTruthy();
  });

  it("says how to save one when there are none, and leads back to the cars", async () => {
    await renderSaved([]);
    expect(screen.getByRole("heading", { level: 1, name: "Saved cars" })).toBeTruthy();
    expect(screen.getByText("No saved cars yet")).toBeTruthy();
    expect(screen.getByRole("link", { name: "See all cars for sale" }).getAttribute("href")).toBe("/cars");
    expect(screen.getByRole("main").className).toMatch(/\bmax-w-6xl\b/);
  });

  it("compares up to three side by side, marking the lowest price and mileage", async () => {
    storyClock();
    await renderSaved([LISTING.macan, LISTING.c200, LISTING.civic, LISTING.hrv]);
    const table = await screen.findByRole("table", { name: "Compare" });
    const compared = () =>
      [...table.querySelectorAll("thead th")].map((h) => within(h as HTMLElement).getByRole("link").textContent);
    expect(compared()).toEqual([
      "2023 Porsche Macan T",
      "2021 Mercedes-Benz C200 Avantgarde",
      "2022 Honda Civic 1.5 RS",
    ]);
    const row = (name: string) =>
      within(within(table).getByRole("rowheader", { name }).closest("tr")!)
        .getAllByRole("cell")
        .map((c) => c.textContent);
    expect(row("Price")).toEqual(["RM 420,000Was RM 440,000", "RM 168,800", "RM 118,000Lowest"]);
    expect(row("Mileage")).toEqual(["12,000 kmLowest", "38,000 km", "41,000 km"]);
    expect(row("Sunroof")).toEqual(["Yes", "—No", "—No"]);

    const hrv = screen.getByRole("checkbox", { name: "Compare 2023 Honda HR-V 1.5 V" });
    expect(hrv.hasAttribute("disabled")).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Compare 2021 Mercedes-Benz C200 Avantgarde" }));
    expect(hrv.hasAttribute("disabled")).toBe(false);
    fireEvent.click(hrv);
    expect(compared()).toEqual(["2023 Porsche Macan T", "2022 Honda Civic 1.5 RS", "2023 Honda HR-V 1.5 V"]);
  });

  it("leaves out the rows the cars share on a phone, until asked for them", async () => {
    await renderSaved([LISTING.c200, LISTING.civic]);
    const table = await screen.findByRole("table", { name: "Compare" });
    const row = (name: string) => within(table).queryByRole("rowheader", { name });
    expect(row("Colour")).toBeTruthy();
    expect(row("Condition")).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "Only show differences" }));
    expect(row("Condition")).toBeTruthy();
  });

  it("drops a saved car that's no longer on the site", async () => {
    const gone = "0193b6c0-0000-7000-8000-00000000dead";
    await renderSaved([gone, LISTING.civic]);
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem("wg_saved_cars")!)).toEqual([LISTING.civic]));
    expect(screen.getByRole("heading", { name: "Your saved car" })).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
});

async function renderCarGone(locale: Locale = "en") {
  request.locale = locale;
  const { default: CarNotFound } = await import("@/app/root/(site)/(pages)/cars/[id]/not-found");
  return renderInPages(await CarNotFound(), locale);
}

describe("a car that's no longer listed", () => {
  it("says so under the site header and leads to the cars for sale", async () => {
    await renderCarGone();
    expect(screen.getByRole("heading", { level: 1, name: "This car is no longer listed" })).toBeTruthy();
    const main = screen.getByRole("main");
    expect(within(main).getByRole("link", { name: "All cars for sale" }).getAttribute("href")).toBe("/cars");
    expect(within(header()).getByRole("button", { name: "Book" })).toBeTruthy();
    // only what the hand-off shows, nothing about the car
    expect(backend.calls.map((call) => call.path).sort()).toEqual([
      "/api/public/booking-terms",
      "/api/public/catalogue",
    ]);
  });

  it.each([
    ["ms", "Kereta ini tidak lagi disenaraikan", "Semua kereta untuk dijual"],
    ["zh-CN", "这辆车已下架", "全部在售车辆"],
  ] as const)("reads in %s", async (locale, title, cars) => {
    await renderCarGone(locale);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(within(screen.getByRole("main")).getByRole("link", { name: cars })).toBeTruthy();
  });
});

async function renderPublicNotFound(locale: Locale = "en") {
  request.locale = locale;
  const { default: PublicNotFound } = await import("@/app/root/(site)/(pages)/not-found");
  return renderInPages(await PublicNotFound(), locale);
}

describe("an address the public site doesn't have", () => {
  it("says so under the site header, then leads to Prices, Cars, Branches and WhatsApp", async () => {
    backend.on("GET /api/public/branches", { status: 200, body: BRANCHES_BODY });
    await renderPublicNotFound();
    expect(within(header()).getByRole("link", { name: "WG Detailing" })).toBeTruthy();
    const main = screen.getByRole("main");
    expect(within(main).getByRole("heading", { level: 1, name: "Page not found" })).toBeTruthy();
    const ways = within(main).getByRole("navigation", { name: "Where to next" });
    expect(
      within(ways)
        .getAllByRole("link")
        .map((a) => [a.textContent, a.getAttribute("href")]),
    ).toEqual([
      ["Prices", "/#prices"],
      ["Cars for sale", "/cars"],
      ["Branches", "/#branches"],
    ]);
    const cheras = within(main).getByRole("link", { name: "WhatsApp Cheras" });
    expect(cheras.getAttribute("href")).toMatch(/^https:\/\/wa\.me\/601100000202\?text=/);
    expect(within(main).getAllByRole("link", { name: /^WhatsApp / })).toHaveLength(3);
  });

  it("still leads on when the Branches can't be read", async () => {
    backend.on("GET /api/public/branches", problemReply("internal", 500));
    await renderPublicNotFound();
    expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toBeTruthy();
    expect(within(screen.getByRole("main")).getByRole("link", { name: "Prices" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /^WhatsApp / })).toBeNull();
  });

  it("reads in Malay", async () => {
    backend.on("GET /api/public/branches", { status: 200, body: BRANCHES_BODY });
    await renderPublicNotFound("ms");
    expect(screen.getByRole("heading", { level: 1, name: "Halaman tidak dijumpai" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Ke mana seterusnya" })).toBeTruthy();
  });
});
