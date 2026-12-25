// @vitest-environment jsdom
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { setTestEnv } from "./support/env";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { request, resetRequest, router } from "./support/public-request";
import type { Locale } from "./support/public-request";
import { BRANCHES_BODY, LISTING, LISTINGS_BODY, SHOWROOM, inReadingOrder, termsBody } from "./support/public-site";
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
      ["Cars (Wheelersgate)", "/#showroom"],
      ["Branches", "/#branches"],
    ]);
    expect(within(header()).getByRole("button", { name: /Language/ })).toBeTruthy();
    expect(within(header()).getByRole("button", { name: "Switch to dark mode" })).toBeTruthy();

    fireEvent.click(within(header()).getByRole("button", { name: "Book" }));
    const dialog = await screen.findByRole("dialog", { name: "Continue in WG Club" });
    expect(within(dialog).getByRole("link", { name: "Continue to WG Club" }).getAttribute("href")).toBe(
      "http://club.localhost:3000/book",
    );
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
        "A RM 100.00 Deposit holds your time on Bookings of RM 300.00 or more. The rest is paid when you collect your car.",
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

async function renderCredits(locale: Locale = "en") {
  request.locale = locale;
  const { default: CreditsPage } = await import("@/app/root/(site)/(pages)/credits/page");
  return renderInApp(<CreditsPage />, locale);
}

const credits = () =>
  within(screen.getByRole("list", { name: "Credits" }))
    .getAllByRole("listitem")
    .map((item) => item.textContent);

describe("the Photo credits page", () => {
  it("credits the borrowed photos, and reads nothing from the backend", async () => {
    await renderCredits();
    expect(screen.getByRole("heading", { level: 1, name: "Photo credits" })).toBeTruthy();
    expect(credits()).toEqual(["Photos borrowed from WG Detailing's Instagram and website for this concept demo."]);
    expect(screen.queryByRole("img")).toBeNull();
    expect(backend.calls).toHaveLength(0);
  });

  it.each([
    ["ms", "Kredit foto", "Foto dipinjam dari Instagram dan laman web WG Detailing untuk demo konsep ini."],
    ["zh-CN", "图片来源", "图片借自 WG Detailing 的 Instagram 和网站，仅用于本概念演示。"],
  ] as const)("reads in %s", async (locale, title, photos) => {
    await renderCredits(locale);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(screen.getByText(photos)).toBeTruthy();
  });

  it("carries the Demo banner and the credit line", async () => {
    const { default: CreditsPage } = await import("@/app/root/(site)/(pages)/credits/page");
    const text = await servedPage(async () => <CreditsPage />);
    expect(text).toContain("Photos borrowed from WG Detailing's Instagram");
    expect(text).toContain("Demo. Every name, phone number and booking here is made up.");
    expect(text).toContain("Concept prototype by Fiqvis, not an official Wheelersgate system");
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
    const photo = screen.getByRole("img", { name: "2021 Mercedes-Benz C200 Avantgarde" });
    expect(photo.getAttribute("src")).toBe(
      `/api/public/listings/${LISTING.c200}/photos/0193b6c0-0000-7000-8000-000000008101`,
    );
    expect(screen.getByText("RM 168,800")).toBeTruthy();
    expect(screen.getByText("38,000 km")).toBeTruthy();
    expect(screen.getByText("Sedan")).toBeTruthy();
    expect(screen.getByText("Obsidian Black")).toBeTruthy();
    expect(screen.getByText("Automatic")).toBeTruthy();
    expect(screen.getByText("Buyers join WG Club with Points and a Ceramic Coating Voucher.")).toBeTruthy();
    expect(screen.getByRole("form", { name: "Ask about this car" })).toBeTruthy();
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
        within(main).getByText("Mileage"),
        within(main).getByRole("form", { name: "Ask about this car" }),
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
    expect(within(main).getByRole("form", { name: "Ask about this car" })).toBeTruthy();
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
        within(main).getByText("Mileage"),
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
    expect(back.getAttribute("href")).toBe("/#showroom");
    expect(back.textContent).toMatch(/^←\sAll cars for sale$/);
    expect(back.className).toMatch(/\bmin-h-11\b/);
    expect(within(header()).getByRole("link", { name: "Wheelersgate Automotives" })).toBeTruthy();
    expect(within(header()).queryByRole("button", { name: "Book" })).toBeNull();
  });

  it("sends an Enquiry, checking the name and number first and leaving the rest to the server", async () => {
    backend.on("POST /api/public/enquiries", { status: 201, body: { name: "Aisyah" } });
    await renderListing(LISTING.civic);
    const form = screen.getByRole("form", { name: "Ask about this car" });
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));
    expect(await within(form).findByText("Enter your name so the sales team knows who to ask for.")).toBeTruthy();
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
    const form = screen.getByRole("form", { name: "Ask about this car" });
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
    const form = screen.getByRole("form", { name: "Ask about this car" });
    fillIn(form);
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));
    expect(await within(form).findByText("Enter a Malaysian mobile number, like 011-0000 0000.")).toBeTruthy();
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
      "Tanya tentang kereta ini",
      "Semua kereta untuk dijual",
    ],
    ["zh-CN", "在售", "购车客户可加入 WG Club，获得积分和一张陶瓷镀膜券。", "咨询这辆车", "全部在售车辆"],
  ] as const)("reads in %s", async (locale, status, buyers, ask, back) => {
    await renderListing(LISTING.civic, locale);
    expect(screen.getByRole("heading", { level: 1, name: "2022 Honda Civic 1.5 RS" })).toBeTruthy();
    expect(screen.getByText(status)).toBeTruthy();
    expect(screen.getByText(buyers)).toBeTruthy();
    expect(screen.getByRole("form", { name: ask })).toBeTruthy();
    expect(screen.getByRole("link", { name: back }).getAttribute("href")).toBe("/#showroom");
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
    expect(within(main).getByRole("link", { name: "All cars for sale" }).getAttribute("href")).toBe("/#showroom");
    expect(within(header()).getByRole("button", { name: "Book" })).toBeTruthy();
    expect(backend.calls).toHaveLength(0);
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
      ["Cars (Wheelersgate)", "/#showroom"],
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
