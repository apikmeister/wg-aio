// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { setTestEnv } from "./support/env";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { dataCache, request, resetRequest, router } from "./support/public-request";
import {
  BRANCHES_BODY,
  CATALOGUE_SERVICES,
  LISTING,
  LISTINGS_BODY,
  catalogueBody,
  clockAt,
  inReadingOrder,
  termsBody,
} from "./support/public-site";
import { renderInApp, renderOnServer } from "./support/render";

const stubs = vi.hoisted(() => () => import("./support/public-request"));
vi.mock("next/headers", async () => (await stubs()).nextHeaders());
vi.mock("next-intl/server", async () => (await stubs()).nextIntlServer(await vi.importActual("next-intl")));
vi.mock("next/cache", async () => (await stubs()).nextCache());
vi.mock("next/navigation", async () => (await stubs()).nextNavigation());

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
  // HeroUI is slow to load the first time
  await import("@/app/root/(site)/page");
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

beforeEach(() => {
  backend.reset();
  resetRequest();
  sessionStorage.clear();
  vi.clearAllMocks();
  setTestEnv({ BACKEND_URL: backend.url });
  backend.on("GET /api/public/catalogue", { status: 200, body: catalogueBody() });
  backend.on("GET /api/public/branches", { status: 200, body: BRANCHES_BODY });
  backend.on("GET /api/public/listings", { status: 200, body: LISTINGS_BODY });
  backend.on("GET /api/public/clock", { status: 200, body: clockAt("2026-12-12", "19:30") });
  backend.on("GET /api/public/booking-terms", { status: 200, body: termsBody() });
});

async function renderHome(locale: "en" | "ms" | "zh-CN" = "en") {
  request.locale = locale;
  const { default: PublicHomePage } = await import("@/app/root/(site)/page");
  return renderInApp(await PublicHomePage(), locale);
}

describe("the header and hero", () => {
  it("passes the visitor's Demo Mode access on to every read and nothing else from their cookies", async () => {
    request.cookies = { "__Host-wg_access": "aaaaaaaaaaaaaaaaaaaaaaaa", "__Host-wg_session": "ssssssssssssssssssss" };
    await renderHome();
    const reads = ["catalogue", "branches", "listings", "clock", "booking-terms"].flatMap((r) =>
      backend.callsTo(`GET /api/public/${r}`),
    );
    expect(reads).toHaveLength(5);
    for (const read of reads) expect(read.headers.cookie).toBe("__Host-wg_access=aaaaaaaaaaaaaaaaaaaaaaaa");
  });

  it("leads with WG's tagline, what it does and the way down to the prices", async () => {
    await renderHome();
    expect(screen.getByRole("heading", { level: 1, name: "Premium care for everyday cars" })).toBeTruthy();
    expect(
      screen.getByText(
        "Washes, polish, ceramic coating and film, with the price for your car's size shown before you book.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "See prices for my car" }).getAttribute("href")).toBe("#prices");
  });

  // Saturday: Kota Damansara opens 9:30–6 pm, the other two 10 am–9 pm; Kota Damansara is shut on Sundays
  it.each([
    ["before the first Branch opens", "08:00", /^Kota Damansara, Cheras and Old Klang Road · opens today at 9:30\sam$/],
    ["while one is open", "19:30", /^Kota Damansara, Cheras and Old Klang Road · open now$/],
    ["after they've all closed", "21:30", /^Kota Damansara, Cheras and Old Klang Road · opens tomorrow at 10\sam$/],
  ])("names the Branches with when they're open, %s, linking to them", async (_, time, places) => {
    backend.on("GET /api/public/clock", { status: 200, body: clockAt("2026-12-12", time) });
    await renderHome();
    expect(screen.getByRole("link", { name: places }).getAttribute("href")).toBe("#branches");
  });

  it("names the day the Branches next open when they're all closed today and tomorrow", async () => {
    const closed = ["2026-12-12", "2026-12-13"].map((date) => ({ date, reason: { en: "Branch closed" } }));
    backend.on("GET /api/public/branches", {
      status: 200,
      body: { branches: BRANCHES_BODY.branches.map((b) => ({ ...b, closedDates: closed })) },
    });
    backend.on("GET /api/public/clock", { status: 200, body: clockAt("2026-12-12", "08:00") });
    await renderHome();
    expect(
      screen.getByRole("link", { name: /^Kota Damansara, Cheras and Old Klang Road · opens Mon at 9:30\sam$/ }),
    ).toBeTruthy();
  });

  it("still names the Branches when the clock can't be read", async () => {
    backend.on("GET /api/public/clock", problemReply("internal", 500));
    await renderHome();
    const places = screen.getByRole("link", { name: "Kota Damansara, Cheras and Old Klang Road." });
    expect(places.getAttribute("href")).toBe("#branches");
  });

  it.each([
    ["ms", /^Kota Damansara, Cheras dan Old Klang Road · buka hari ini pada 9:30\sPG$/],
    ["zh-CN", /^哥打白沙罗、蕉赖和旧巴生路 · 今天上午9:30开门$/],
  ] as const)("says where and when in %s", async (locale, places) => {
    backend.on("GET /api/public/clock", { status: 200, body: clockAt("2026-12-12", "08:00") });
    await renderHome(locale);
    expect(screen.getByRole("link", { name: places }).getAttribute("href")).toBe("#branches");
  });

  it("opens the hand-off from Book", async () => {
    await renderHome();
    fireEvent.click(within(screen.getByRole("banner")).getByRole("button", { name: "Book" }));
    expect(await screen.findByRole("dialog", { name: "Continue in WG Club" })).toBeTruthy();
  });
});

const menuButton = () => within(screen.getByRole("banner")).getByRole("button", { name: "Menu" });
async function openMenu() {
  menuButton().focus();
  fireEvent.click(menuButton());
  return screen.findByRole("dialog", { name: "Menu" });
}
const menuIsClosed = () => waitFor(() => expect(screen.queryByRole("dialog", { name: "Menu" })).toBeNull());

describe("the full-screen menu", () => {
  it("holds the section links, WG Club and the language", async () => {
    await renderHome();
    expect(screen.queryByRole("dialog", { name: "Menu" })).toBeNull();
    const menu = await openMenu();
    const nav = within(menu).getByRole("navigation", { name: "Main" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Prices", "#prices"],
      ["Cars (Wheelersgate)", "#showroom"],
      ["Branches", "#branches"],
    ]);
    // the order they come in on the page
    expect(inReadingOrder(links.map((link) => document.querySelector(link.getAttribute("href")!)!))).toBe(true);
    expect(within(nav).getByRole("button", { name: "WG Club" })).toBeTruthy();
    expect(within(menu).getByRole("button", { name: /Language/ })).toBeTruthy();
  });

  it("takes the focus in, and gives it back to the menu button on Escape", async () => {
    await renderHome();
    const menu = await openMenu();
    await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await menuIsClosed();
    await waitFor(() => expect(document.activeElement).toBe(menuButton()));
  });

  it("closes with its own button", async () => {
    await renderHome();
    fireEvent.click(within(await openMenu()).getByRole("button", { name: "Close menu" }));
    await menuIsClosed();
  });

  it("closes when a section is picked", async () => {
    await renderHome();
    fireEvent.click(within(await openMenu()).getByRole("link", { name: "Branches" }));
    await menuIsClosed();
  });

  it("gives way to the hand-off when WG Club is picked", async () => {
    await renderHome();
    fireEvent.click(within(await openMenu()).getByRole("button", { name: "WG Club" }));
    expect(await screen.findByRole("dialog", { name: "Continue in WG Club" })).toBeTruthy();
    await menuIsClosed();
  });
});

const figures = () => screen.getByRole("region", { name: "WG in numbers" });
const counted = () => {
  const values = within(figures()).getAllByRole("definition");
  return within(figures())
    .getAllByRole("term")
    .map((term, i) => `${values[i]!.textContent} ${term.textContent}`);
};

describe("the trust figures", () => {
  it("counts the Branches, the Services priced by size, the cars for sale and the days a Branch is open", async () => {
    await renderHome();
    expect(counted()).toEqual([
      "3 Branches, one price list",
      "11 Services, priced by car size",
      "4 Cars for sale now",
      "7 Days a week a branch is open",
    ]);
  });

  it("follows the data: a day counts when any Branch opens, and only Available cars are for sale", async () => {
    const [cheras, kd] = BRANCHES_BODY.branches;
    const closedOn = (days: number[]) =>
      cheras!.hours.map((h) => (days.includes(h.weekday) ? { ...h, opensAt: null, closesAt: null } : h));
    backend.on("GET /api/public/branches", {
      status: 200,
      body: {
        branches: [
          { ...cheras, hours: closedOn([0, 1]) },
          { ...kd, hours: closedOn([0, 2]) },
        ],
      },
    });
    backend.on("GET /api/public/catalogue", {
      status: 200,
      body: catalogueBody(CATALOGUE_SERVICES.filter((s) => s.code !== "hydro_sealant")),
    });
    const [first, second, ...others] = LISTINGS_BODY.listings;
    backend.on("GET /api/public/listings", {
      status: 200,
      body: { listings: [first, { ...second, status: "reserved" }, ...others.map((l) => ({ ...l, status: "sold" }))] },
    });
    await renderHome();
    expect(counted()).toEqual([
      "2 Branches, one price list",
      "10 Services, priced by car size",
      "1 Car for sale now",
      "6 Days a week a branch is open",
    ]);
  });

  it.each([
    ["branches", ["11 Services, priced by car size", "4 Cars for sale now"]],
    ["catalogue", ["3 Branches, one price list", "4 Cars for sale now", "7 Days a week a branch is open"]],
    ["listings", ["3 Branches, one price list", "11 Services, priced by car size", "7 Days a week a branch is open"]],
  ])("leaves out what it can't count when the %s can't be read", async (read, left) => {
    backend.on(`GET /api/public/${read}`, problemReply("internal", 500));
    await renderHome();
    expect(counted()).toEqual(left);
  });

  it("shows no figures at all when nothing can be read", async () => {
    for (const read of ["branches", "catalogue", "listings"]) {
      backend.on(`GET /api/public/${read}`, problemReply("internal", 500));
    }
    await renderHome();
    expect(screen.queryByRole("region", { name: "WG in numbers" })).toBeNull();
  });
});

const tiles = () => within(screen.getByRole("list", { name: "Services" })).getAllByRole("link");
const tile = (name: string) => tiles().find((link) => within(link).queryByText(name))!;

describe("the Service tiles", () => {
  it("gives each step, the inside and film a tile with the lowest price the server gives", async () => {
    await renderHome();
    // the small car's prices, and the cheapest film Service's own from price
    expect(tiles().map((link) => link.textContent)).toEqual([
      "Premium Car Washfrom RM 24",
      "Wash + Hydro Sealantfrom RM 60",
      "Polishfrom RM 231",
      "Ceramic Coatingfrom RM 662",
      "Seats, carpet and sanitisingfrom RM 51",
      "PPF and window filmfrom RM 399",
    ]);
    expect(screen.getByRole("img", { name: "WG photo: ceramic coating going on" })).toBeTruthy();
  });

  it("finds the lowest price whichever size and polish has it", async () => {
    const at = (code: string, rm: number[]) => {
      const service = CATALOGUE_SERVICES.find((s) => s.code === code)!;
      return { ...service, rates: service.rates.map((r, i) => ({ ...r, priceSen: rm[i]! * 100 })) };
    };
    backend.on("GET /api/public/catalogue", {
      status: 200,
      body: catalogueBody([
        at("premium_car_wash", [44, 33, 22, 55]),
        at("basic_polish", [400, 390, 380, 370]),
        at("fine_polish", [360, 350, 340, 345]),
      ]),
    });
    await renderHome();
    expect(tile("Premium Car Wash").textContent).toContain("from RM 22");
    expect(tile("Polish").textContent).toContain("from RM 340");
    expect(tiles()).toHaveLength(2);
  });

  it("shows no price for film when the server gives none", async () => {
    backend.on("GET /api/public/catalogue", {
      status: 200,
      body: catalogueBody(CATALOGUE_SERVICES.map((s) => ({ ...s, fromSen: null }))),
    });
    await renderHome();
    expect(tile("PPF and window film").textContent).toBe("PPF and window filmGet a quote");
  });

  it("picks the tile's step and goes on to the car's size", async () => {
    await renderHome();
    expect(tile("Ceramic Coating").getAttribute("href")).toBe("#size");
    fireEvent.click(tile("Ceramic Coating"));
    expect(within(step("Ceramic Coating")).getByRole("button", { name: "Chosen" })).toBeTruthy();
    expect(tile("Ceramic Coating").textContent).toContain("Chosen");
    expect(within(tray()).getByText("RM 792")).toBeTruthy();
    expect((await handedOff()).searchParams.get("services")).toBe("basic_polish,ceramic_coating");
    await closeHandoff();

    // a second press keeps it, and another tile takes its place
    fireEvent.click(tile("Ceramic Coating"));
    expect(within(tray()).getByText("RM 792")).toBeTruthy();
    fireEvent.click(tile("Premium Car Wash"));
    expect(within(tray()).getByText("RM 31")).toBeTruthy();
    expect(within(step("Ceramic Coating")).getByRole("button", { name: "Choose" })).toBeTruthy();
  });

  it.each([
    ["Seats, carpet and sanitising", "Inside"],
    ["PPF and window film", "PPF and window film"],
  ])("leads from %s to its block in the price list, picking nothing", async (name, block) => {
    await renderHome();
    const target = document.querySelector(tile(name).getAttribute("href")!)!;
    expect(within(target as HTMLElement).getByRole("heading", { name: block })).toBeTruthy();
    fireEvent.click(tile(name));
    expect(screen.queryByRole("region", { name: "Estimate" })).toBeNull();
  });

  it("goes away with the prices, which say why", async () => {
    backend.on("GET /api/public/catalogue", problemReply("internal", 500));
    await renderHome();
    expect(screen.queryByRole("list", { name: "Services" })).toBeNull();
    expect(within(prices()).getByRole("alert")).toBeTruthy();
  });
});

const prices = () => screen.getByRole("region", { name: "What does your car need?" });
const step = (name: string) => within(prices()).getByRole("group", { name });
// the big price is read out with the step's Choose button
const priced = (name: string, price: string) => within(step(name)).queryByRole("button", { description: price });
const pick = (name: string) => fireEvent.click(within(step(name)).getByRole("button", { name: /^Choose$|^Chosen$/ }));
const label = (input: HTMLElement) => input.closest("label")?.textContent;

// the WG Club link the hand-off dialog offers once the tray's button is pressed
async function handedOff() {
  const tray = screen.getByRole("region", { name: "Estimate" });
  fireEvent.click(within(tray).getByRole("button", { name: "Book in WG Club" }));
  const dialog = await screen.findByRole("dialog", { name: "Continue in WG Club" });
  return new URL(within(dialog).getByRole("link", { name: "Continue to WG Club" }).getAttribute("href")!);
}

async function closeHandoff() {
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Not now" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

const tray = () => screen.getByRole("region", { name: "Estimate" });
const openTray = () => fireEvent.click(within(tray()).getByRole("button", { name: /^Estimate · / }));
// the picked size sits on a plate inside its line
const sizeLine = (text: string) => (_: string, el: Element | null) =>
  el?.tagName === "SPAN" && !!el.querySelector("span") && el.textContent === text;

describe("the estimate tray", () => {
  it("shows no size as picked until the visitor picks one, and doesn't send one", async () => {
    await renderHome();
    const sizes = within(prices()).getByRole("radiogroup", { name: "Car size" });
    expect(
      within(sizes)
        .getAllByRole("radio")
        .filter((r) => (r as HTMLInputElement).checked),
    ).toEqual([]);
    pick("Premium Car Wash");
    // still priced at Medium, and saying so
    expect(within(tray()).getByText("RM 31")).toBeTruthy();
    expect(within(tray()).getByText("Size: not picked yet · prices shown for Medium")).toBeTruthy();
    expect(within(tray()).getByRole("link", { name: "Change size" }).getAttribute("href")).toBe("#size");

    const link = await handedOff();
    expect([...link.searchParams.keys()]).toEqual(["services"]);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("group", { name: "Carried over · size not picked yet" })).toBeTruthy();
    expect(within(dialog).getByText("Size: not picked yet · prices shown for Medium")).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "Change size" }).getAttribute("href")).toBe("#size");
  });

  it("names the size once it's picked, and sends it", async () => {
    await renderHome();
    pick("Premium Car Wash");
    fireEvent.click(within(prices()).getByRole("radio", { name: /Large/ }));
    expect(within(prices()).getByRole("radio", { name: /Large/ })).toHaveProperty("checked", true);
    expect(within(tray()).getByText(sizeLine("Size: Large"))).toBeTruthy();
    expect(within(tray()).getByRole("link", { name: "Change size" })).toBeTruthy();
    expect(within(tray()).queryByText(/not picked/)).toBeNull();

    const link = await handedOff();
    expect(link.searchParams.get("size")).toBe("L");
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(sizeLine("Size: Large"))).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "Change size" })).toBeTruthy();
  });

  it("names each line by the tile picked, with the catalogue's Services in small text under it", async () => {
    await renderHome();
    fireEvent.click(within(step("Ceramic Coating")).getByRole("radio", { name: "Deep swirls" }));
    fireEvent.click(within(prices()).getByRole("checkbox", { name: /Leather seats/ }));
    // 1,052 + 581
    expect(within(tray()).getByText("RM 1,633")).toBeTruthy();
    const toggle = within(tray()).getByRole("button", { name: "Estimate · 2 picks" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(within(tray()).queryByRole("list")).toBeNull();

    openTray();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const [lasting, leather, ...rest] = within(tray()).getAllByRole("listitem");
    expect(rest).toEqual([]);
    expect(within(lasting!).getByText("Ceramic Coating · Deep swirls")).toBeTruthy();
    expect(within(lasting!).getByText("Fine Polish + Ceramic Coating")).toBeTruthy();
    expect(within(lasting!).getByText("RM 1,052")).toBeTruthy();
    expect(within(leather!).getByText("Leather seats")).toBeTruthy();
    expect(within(leather!).getByText("Leather Cleaning & Treatment")).toBeTruthy();
    expect(within(leather!).getByText("RM 581")).toBeTruthy();
  });

  it("takes a line off and unpicks its tile with the line's remove button", async () => {
    await renderHome();
    pick("Wash + Hydro Sealant");
    const leather = within(prices()).getByRole("checkbox", { name: /Leather seats/ });
    fireEvent.click(leather);
    openTray();

    fireEvent.click(within(tray()).getByRole("button", { name: "Remove Wash + Hydro Sealant" }));
    expect(
      within(step("Wash + Hydro Sealant")).getByRole("button", { name: "Choose" }).getAttribute("aria-pressed"),
    ).toBe("false");
    expect(within(tray()).getByText("Estimate · 1 pick")).toBeTruthy();
    expect(
      within(tray())
        .getAllByRole("listitem")
        .map((l) => within(l).getByText(/^RM/).textContent),
    ).toEqual(["RM 581"]);
    expect((await handedOff()).searchParams.get("services")).toBe("leather_cleaning");
    await closeHandoff();

    fireEvent.click(within(tray()).getByRole("button", { name: "Remove Leather seats" }));
    expect(leather).toHaveProperty("checked", false);
    expect(screen.queryByRole("region", { name: "Estimate" })).toBeNull();
  });
});

describe("the estimate, kept while the visitor looks elsewhere", () => {
  // as a car's page takes the place of the home page
  const leave = () => cleanup();
  const comeBack = () => renderHome();
  const sizePicked = () =>
    within(prices())
      .getAllByRole("radio")
      .filter((r) => (r as HTMLInputElement).checked)
      .map((r) => r.getAttribute("value"));
  const kept = (picks: unknown) =>
    sessionStorage.setItem("wg.estimate", typeof picks === "string" ? picks : JSON.stringify(picks));

  it("comes back with the size and every pick, priced from the catalogue just loaded", async () => {
    await renderHome();
    fireEvent.click(within(prices()).getByRole("radio", { name: /Large/ }));
    fireEvent.click(within(step("Ceramic Coating")).getByRole("radio", { name: "Deep swirls" }));
    fireEvent.click(within(prices()).getByRole("checkbox", { name: /Leather seats/ }));
    // 621 + 631 + 631
    expect(within(tray()).getByText("RM 1,883")).toBeTruthy();
    leave();

    dataCache.clear();
    backend.on("GET /api/public/catalogue", {
      status: 200,
      body: catalogueBody(
        CATALOGUE_SERVICES.map((s) =>
          s.code === "leather_cleaning" ? { ...s, rates: s.rates.map((r) => ({ ...r, priceSen: 10000 })) } : s,
        ),
      ),
    });
    await comeBack();
    expect(within(prices()).getByRole("radio", { name: /Large/ })).toHaveProperty("checked", true);
    expect(within(step("Ceramic Coating")).getByRole("button", { name: "Chosen" })).toBeTruthy();
    expect(within(prices()).getByRole("checkbox", { name: /Leather seats/ })).toHaveProperty("checked", true);
    expect(within(tray()).getByText("Estimate · 2 picks")).toBeTruthy();
    expect(within(tray()).getByText("RM 1,352")).toBeTruthy();
    const link = await handedOff();
    expect(link.searchParams.get("size")).toBe("L");
    expect(link.searchParams.get("services")).toBe("fine_polish,ceramic_coating,leather_cleaning");
  });

  it("keeps the picks only, never a price or a name", async () => {
    await renderHome();
    fireEvent.click(within(prices()).getByRole("radio", { name: /Large/ }));
    pick("Premium Car Wash");
    expect(Object.keys(sessionStorage)).toEqual(["wg.estimate"]);
    expect(JSON.parse(sessionStorage.getItem("wg.estimate")!)).toEqual({
      size: "L",
      step: "wash",
      polish: {},
      extras: [],
    });
  });

  it("still says so when no size was picked", async () => {
    await renderHome();
    pick("Premium Car Wash");
    leave();
    await comeBack();
    expect(within(tray()).getByText("Size: not picked yet · prices shown for Medium")).toBeTruthy();
    expect(sizePicked()).toEqual([]);
  });

  it("keeps removed picks removed, and forgets the estimate with the last of them", async () => {
    await renderHome();
    pick("Premium Car Wash");
    fireEvent.click(within(prices()).getByRole("checkbox", { name: /Leather seats/ }));
    openTray();
    fireEvent.click(within(tray()).getByRole("button", { name: "Remove Premium Car Wash" }));
    leave();

    await comeBack();
    expect(within(tray()).getByText("Estimate · 1 pick")).toBeTruthy();
    expect(within(step("Premium Car Wash")).getByRole("button", { name: "Choose" })).toBeTruthy();
    fireEvent.click(within(prices()).getByRole("checkbox", { name: /Leather seats/ }));
    expect(sessionStorage.length).toBe(0);
    leave();

    await comeBack();
    expect(screen.queryByRole("region", { name: "Estimate" })).toBeNull();
  });

  it.each([
    ["text that isn't JSON", "{size:"],
    ["null", "null"],
    ["a list", []],
    ["the wrong shapes", { size: 3, step: ["wash"], polish: "fine_polish", extras: "sanitising" }],
    ["names nobody offers", { size: "XXL", step: "toString", polish: { polish: "free" }, extras: ["ceramic_coating"] }],
  ])("ignores %s", async (_, junk) => {
    kept(junk);
    await renderHome();
    expect(screen.queryByRole("region", { name: "Estimate" })).toBeNull();
    expect(sizePicked()).toEqual([]);
    pick("Polish");
    expect(within(tray()).getByText("RM 261")).toBeTruthy();
  });

  it("takes the good picks from among the bad, each once", async () => {
    kept({
      size: "S",
      step: "polish",
      polish: { polish: "fine_polish" },
      extras: ["nope", "sanitising", "sanitising"],
    });
    await renderHome();
    expect(within(tray()).getByText("Estimate · 2 picks")).toBeTruthy();
    // 421 + 51
    expect(within(tray()).getByText("RM 472")).toBeTruthy();
  });

  it("leaves out a pick the catalogue no longer prices", async () => {
    await renderHome();
    pick("Wash + Hydro Sealant");
    fireEvent.click(within(prices()).getByRole("checkbox", { name: /Leather seats/ }));
    fireEvent.click(within(prices()).getByRole("checkbox", { name: /Fabric seats/ }));
    leave();

    dataCache.clear();
    backend.on("GET /api/public/catalogue", {
      status: 200,
      body: catalogueBody(CATALOGUE_SERVICES.filter((s) => !["hydro_sealant", "leather_cleaning"].includes(s.code))),
    });
    await comeBack();
    expect(within(tray()).getByText("Estimate · 1 pick")).toBeTruthy();
    expect((await handedOff()).searchParams.get("services")).toBe("fabric_cleaning");
    await closeHandoff();
    fireEvent.click(within(prices()).getByRole("checkbox", { name: /Fabric seats/ }));
    expect(sessionStorage.length).toBe(0);
  });

  it("waits for the prices when they fail on the way back", async () => {
    await renderHome();
    pick("Premium Car Wash");
    leave();

    dataCache.clear();
    backend.on("GET /api/public/catalogue", problemReply("internal", 500));
    const { rerender } = await comeBack();
    expect(screen.queryByRole("region", { name: "Estimate" })).toBeNull();
    backend.on("GET /api/public/catalogue", { status: 200, body: catalogueBody() });
    const { default: PublicHomePage } = await import("@/app/root/(site)/page");
    rerender(await PublicHomePage());
    expect(within(tray()).getByText("RM 31")).toBeTruthy();
  });

  it("works as before when the browser won't store anything", async () => {
    const refuse = () => {
      throw new DOMException("denied", "SecurityError");
    };
    const spies = (["getItem", "setItem", "removeItem"] as const).map((call) =>
      vi.spyOn(Storage.prototype, call).mockImplementation(refuse),
    );
    try {
      await renderHome();
      pick("Premium Car Wash");
      expect(within(tray()).getByText("RM 31")).toBeTruthy();
      pick("Premium Car Wash");
      expect(screen.queryByRole("region", { name: "Estimate" })).toBeNull();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it("starts from the server's page before it adds the picks, so the two always match", async () => {
    const { default: PublicHomePage } = await import("@/app/root/(site)/page");
    const hydrate = renderOnServer(await PublicHomePage());
    kept({ size: "L", step: "wash", polish: {}, extras: [] });
    const onMismatch = vi.fn();
    hydrate(onMismatch);
    expect(within(await screen.findByRole("region", { name: "Estimate" })).getByText("RM 36")).toBeTruthy();
    expect(onMismatch).not.toHaveBeenCalled();
  });
});

describe("the prices", () => {
  it("asks for the car's size first, as plate tiles the arrow keys move through", async () => {
    await renderHome();
    const sizes = within(prices()).getByRole("radiogroup", { name: "Car size" });
    const tiles = within(sizes).getAllByRole("radio");
    expect(tiles.map((t) => t.getAttribute("value"))).toEqual(["S", "M", "L", "XL"]);
    expect(within(sizes).getByText("Civic, Vios")).toBeTruthy();

    fireEvent.click(within(sizes).getByRole("radio", { name: /Medium/ }));
    expect(within(sizes).getByRole("radio", { name: /Medium/ })).toHaveProperty("checked", true);
    fireEvent.keyDown(within(sizes).getByRole("radio", { name: /Medium/ }), { key: "ArrowRight" });
    expect(within(sizes).getByRole("radio", { name: /Large/ })).toHaveProperty("checked", true);
    fireEvent.keyDown(within(sizes).getByRole("radio", { name: /Large/ }), { key: "ArrowLeft" });
    fireEvent.keyDown(within(sizes).getByRole("radio", { name: /Medium/ }), { key: "ArrowLeft" });
    expect(within(sizes).getByRole("radio", { name: /Small/ })).toHaveProperty("checked", true);
  });

  it("prices the four Outside steps for the chosen size from the catalogue", async () => {
    await renderHome();
    expect(within(prices()).getByRole("group", { name: "Outside" })).toBeTruthy();
    expect(priced("Premium Car Wash", "RM 31")).toBeTruthy();
    expect(priced("Wash + Hydro Sealant", "RM 72")).toBeTruthy();
    expect(priced("Polish", "RM 261")).toBeTruthy();
    expect(priced("Ceramic Coating", "RM 792")).toBeTruthy();
    expect(within(step("Ceramic Coating")).getByRole("img", { name: "Shine 4 of 4" })).toBeTruthy();
    // the trade name leads, with the everyday name under it
    expect(within(step("Premium Car Wash")).getByText("Clean")).toBeTruthy();
    expect(within(step("Wash + Hydro Sealant")).getByText("Clean + beading")).toBeTruthy();
    expect(within(step("Polish")).getByText("Gloss back")).toBeTruthy();
    expect(within(step("Ceramic Coating")).getByText("Gloss that lasts")).toBeTruthy();
    expect(within(step("Wash + Hydro Sealant")).getByText("Wash, plus Hydro Sealant")).toBeTruthy();
    expect(within(step("Ceramic Coating")).getByText("Polish, plus Ceramic Coating")).toBeTruthy();

    fireEvent.click(within(step("Ceramic Coating")).getByRole("radio", { name: "Deep swirls" }));
    expect(priced("Ceramic Coating", "RM 1,052")).toBeTruthy();

    fireEvent.click(within(prices()).getByRole("radio", { name: /^XL/ }));
    expect(priced("Premium Car Wash", "RM 41")).toBeTruthy();
    expect(priced("Ceramic Coating", "RM 1,512")).toBeTruthy();
  });

  it("picks a card by its swirl level or a tap anywhere on it, unpicks it by another tap, and keeps each card's own level", async () => {
    await renderHome();
    const chosen = (name: string) =>
      within(step(name))
        .getByRole("button", { name: /^Choose$|^Chosen$/ })
        .getAttribute("aria-pressed");
    expect(within(step("Polish")).getByText("Not sure? We check at Inspect.")).toBeTruthy();

    fireEvent.click(within(step("Polish")).getByRole("radio", { name: "Deep swirls" }));
    expect(chosen("Polish")).toBe("true");
    expect(priced("Polish", "RM 521")).toBeTruthy();
    expect(priced("Ceramic Coating", "RM 792")).toBeTruthy();

    // the level already lit picks the card too
    fireEvent.click(within(step("Ceramic Coating")).getByRole("radio", { name: "Light swirls" }));
    expect(chosen("Ceramic Coating")).toBe("true");
    expect(chosen("Polish")).toBe("false");
    expect(priced("Polish", "RM 521")).toBeTruthy();

    // a near miss beside the swirl buttons leaves the card alone
    fireEvent.click(within(step("Ceramic Coating")).getByText("Not sure? We check at Inspect."));
    expect(chosen("Ceramic Coating")).toBe("true");

    fireEvent.click(within(step("Premium Car Wash")).getByText("Wheels and tyres"));
    expect(chosen("Premium Car Wash")).toBe("true");
    fireEvent.click(within(step("Premium Car Wash")).getByText("Wheels and tyres"));
    expect(chosen("Premium Car Wash")).toBe("false");
  });

  it.each([
    ["Premium Car Wash", null, "premium_car_wash"],
    ["Wash + Hydro Sealant", null, "premium_car_wash,hydro_sealant"],
    ["Polish", "Light swirls", "basic_polish"],
    ["Polish", "Deep swirls", "fine_polish"],
    ["Ceramic Coating", "Light swirls", "basic_polish,ceramic_coating"],
    ["Ceramic Coating", "Deep swirls", "fine_polish,ceramic_coating"],
  ])("hands %s (%s) over to WG Club as its Services and the size, never a price", async (name, swirls, services) => {
    await renderHome();
    fireEvent.click(within(prices()).getByRole("radio", { name: /Large/ }));
    if (swirls) fireEvent.click(within(step(name)).getByRole("radio", { name: swirls }));
    else pick(name);
    const link = await handedOff();
    expect(link.origin + link.pathname).toBe("http://club.localhost:3000/book");
    expect([...link.searchParams.keys()]).toEqual(["size", "services"]);
    expect(link.searchParams.get("size")).toBe("L");
    expect(link.searchParams.get("services")).toBe(services);
  });

  it("keeps one Outside step at a time and adds Inside and Fix a problem on top", async () => {
    await renderHome();
    pick("Premium Car Wash");
    pick("Ceramic Coating");
    expect(within(step("Premium Car Wash")).getByRole("button", { name: "Choose" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
    const chosen = within(step("Ceramic Coating")).getByRole("button", { name: "Chosen" });
    expect(chosen.getAttribute("aria-pressed")).toBe("true");

    const inside = within(prices()).getByRole("group", { name: "Inside" });
    expect(within(inside).getAllByRole("checkbox").map(label)).toEqual([
      "Sanitise and deodoriseRM 61",
      "Dashboard, doors and carpetRM 441",
      "Leather seatsRM 581",
      "Fabric seatsRM 651",
    ]);
    fireEvent.click(within(inside).getByRole("checkbox", { name: /Leather seats/ }));
    const fix = within(prices()).getByRole("group", { name: "Fix a problem" });
    expect(within(fix).getAllByRole("checkbox")).toHaveLength(2);
    fireEvent.click(within(fix).getByRole("checkbox", { name: /Cloudy headlights/ }));

    expect(within(tray()).getByText("Estimate · 3 picks")).toBeTruthy();
    // 261 + 531 + 581 + 241, shown and never sent
    expect(within(tray()).getByText("RM 1,614")).toBeTruthy();
    expect(within(tray()).getByText("Final price agreed when we inspect your car, before we start")).toBeTruthy();
    expect((await handedOff()).searchParams.get("services")).toBe(
      "basic_polish,ceramic_coating,leather_cleaning,headlight_restoration",
    );
  });

  it("takes the estimate tray away once nothing is picked, with booking as its only button", async () => {
    await renderHome();
    expect(screen.queryByRole("region", { name: "Estimate" })).toBeNull();
    pick("Premium Car Wash");
    expect(
      within(tray())
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Estimate · 1 pick", "Book in WG Club"]);
    pick("Premium Car Wash");
    expect(screen.queryByRole("region", { name: "Estimate" })).toBeNull();
  });

  it("never offers an add-on on its own, or a step the catalogue can't price", async () => {
    backend.on("GET /api/public/catalogue", {
      status: 200,
      body: catalogueBody(CATALOGUE_SERVICES.filter((s) => s.code !== "hydro_sealant")),
    });
    await renderHome();
    expect(within(prices()).queryByRole("group", { name: "Wash + Hydro Sealant" })).toBeNull();
    expect(within(prices()).getByRole("group", { name: "Premium Car Wash" })).toBeTruthy();
    for (const name of ["Inside", "Fix a problem"]) {
      const offered = within(within(prices()).getByRole("group", { name })).getAllByRole("checkbox");
      expect(offered.map(label).join()).not.toMatch(/Ceramic|Sealant/);
    }
  });

  it("hands PPF and window film over as a Quotation Request for that Service, with the catalogue's from price", async () => {
    await renderHome();
    pick("Premium Car Wash");
    const film = within(prices()).getByRole("group", { name: "PPF and window film" });
    const quotes = within(film).getAllByRole("button");
    expect(quotes.map((l) => l.textContent)).toEqual([
      "Partial PPFfrom RM 1,599Get a quote",
      "Full Car PPFfrom RM 2,999Get a quote",
      "Headlights & Side Mirrors PPFfrom RM 399Get a quote",
      "Window FilmGet a quote",
    ]);

    fireEvent.click(within(film).getByRole("button", { name: /^Window Film/ }));
    const dialog = await screen.findByRole("dialog", { name: "Continue in WG Club" });
    const carried = within(dialog).getByRole("group", { name: "Carried over · Quotation Request" });
    expect(within(carried).getByText("Window Film")).toBeTruthy();
    expect(within(carried).queryByText(/Premium Car Wash|Estimate/)).toBeNull();
    // a Quotation's Deposit is the Branch's to set, so none is promised here
    expect(within(dialog).queryByText(/Deposit/)).toBeNull();
    expect(within(dialog).getByRole("link", { name: "Continue to WG Club" }).getAttribute("href")).toBe(
      "http://club.localhost:3000/quotes/new?service=window_film",
    );
    await closeHandoff();

    // the tray's own button still books what's picked
    expect((await handedOff()).pathname).toBe("/book");
  });

  it("keeps the full price list behind a disclosure, with the chosen size lit", async () => {
    await renderHome();
    fireEvent.click(within(prices()).getByRole("button", { name: "Full price list" }));
    const table = within(prices()).getByRole("table");
    const headers = () =>
      within(table)
        .getAllByRole("columnheader")
        .map((h) => h.textContent);
    // lit for the prices shown, but not called the visitor's size until they pick it
    expect(headers()).toEqual(["Service", "S", "M", "L", "XL"]);
    const wash = within(table).getByRole("row", { name: /Premium Car Wash/ });
    expect(
      within(wash)
        .getAllByRole("cell")
        .map((c) => c.textContent),
    ).toEqual(["RM 24", "RM 31", "RM 36", "RM 41"]);
    expect(within(table).getAllByRole("row")).toHaveLength(12);

    fireEvent.click(within(prices()).getByRole("radio", { name: /Large/ }));
    expect(headers()).toEqual(["Service", "S", "M", "L your size", "XL"]);
  });

  it("says so when there are no prices yet", async () => {
    backend.on("GET /api/public/catalogue", { status: 200, body: catalogueBody([]) });
    await renderHome();
    expect(within(prices()).getByText("Prices are being updated")).toBeTruthy();
    expect(within(prices()).queryByRole("radiogroup", { name: "Car size" })).toBeNull();
  });

  it("shows the problem with its trace and a retry when the catalogue can't be read", async () => {
    backend.on("GET /api/public/catalogue", problemReply("internal", 500));
    await renderHome();
    const alert = within(prices()).getByRole("alert");
    expect(within(alert).getByText("Something went wrong on our side.")).toBeTruthy();
    expect(within(alert).getByText("Trace ID: trace-0000")).toBeTruthy();
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(router.refresh).toHaveBeenCalled();
    expect(screen.getByRole("region", { name: "Branches" })).toBeTruthy();
  });
});

const branches = () => screen.getByRole("region", { name: "Branches" });
const branch = (name: string) => within(branches()).getByRole("article", { name });

describe("the Branches", () => {
  it("says which are open now and when the others open, by the Demo Clock", async () => {
    await renderHome();
    expect(within(branch("Cheras")).getByText("Open now")).toBeTruthy();
    expect(within(branch("Old Klang Road")).getByText("Open now")).toBeTruthy();
    // Saturday evening, and Kota Damansara is shut on Sundays
    expect(within(branch("Kota Damansara")).getByText(/^Opens Mon 9:30\sam$/)).toBeTruthy();
  });

  it.each([
    ["2026-12-11", "19:30", /^Opens tomorrow 9:30\sam$/],
    ["2026-12-12", "08:00", /^Opens today 9:30\sam$/],
    ["2026-12-12", "12:00", /^Open now$/],
  ])("on %s at %s Kota Damansara reads %s", async (day, time, status) => {
    backend.on("GET /api/public/clock", { status: 200, body: clockAt(day, time) });
    await renderHome();
    expect(within(branch("Kota Damansara")).getByText(status)).toBeTruthy();
  });

  it("skips a closed date when it says when a Branch opens", async () => {
    const [cheras, kd, okr] = BRANCHES_BODY.branches;
    const closed = { date: "2026-12-14", reason: { en: "Branch closed" } };
    backend.on("GET /api/public/branches", {
      status: 200,
      body: { branches: [cheras, { ...kd, closedDates: [closed] }, okr] },
    });
    await renderHome();
    expect(within(branch("Kota Damansara")).getByText(/^Opens Tue 9:30\sam$/)).toBeTruthy();
  });

  it("reads the clock afresh on every visit while the hours come from the cache", async () => {
    backend.on("GET /api/public/clock", { status: 200, body: clockAt("2026-12-12", "08:00") });
    await renderHome();
    expect(within(branch("Cheras")).getByText(/^Opens today 10\sam$/)).toBeTruthy();
    cleanup();

    backend.on("GET /api/public/clock", { status: 200, body: clockAt("2026-12-12", "10:30") });
    await renderHome();
    expect(within(branch("Cheras")).getByText("Open now")).toBeTruthy();
    expect(backend.callsTo("GET /api/public/clock")).toHaveLength(2);
    expect(backend.callsTo("GET /api/public/branches")).toHaveLength(1);
  });

  it("gives each Branch its address, hours and how to visit", async () => {
    await renderHome();
    const kd = branch("Kota Damansara");
    expect(within(kd).getByText("Jalan PJU 3/43, Kota Damansara")).toBeTruthy();
    expect(within(kd).getByText(/^Mon–Sat · 9:30\sam–6\spm$/)).toBeTruthy();
    expect(within(kd).getByText("Sun · Closed")).toBeTruthy();
    expect(within(kd).getByText("Appointment recommended")).toBeTruthy();

    const okr = branch("Old Klang Road");
    expect(within(okr).getByText(/^Daily · 10\sam–9\spm$/)).toBeTruthy();
    expect(within(okr).getByText("Walk-ins welcome")).toBeTruthy();
    expect(within(okr).getByText("No film work")).toBeTruthy();
    expect(within(branch("Cheras")).queryByText("No film work")).toBeNull();
  });

  it("gives each Branch Directions, Call and WhatsApp buttons, each a full tap target", async () => {
    await renderHome();
    const kd = branch("Kota Damansara");
    const link = (name: string) => within(kd).getByRole("link", { name });
    expect(link("Directions").getAttribute("href")).toBe("https://maps.example/kd");
    expect(link("Call").getAttribute("href")).toBe("tel:+601100000101");
    const whatsApp = new URL(link("WhatsApp").getAttribute("href")!);
    expect(`${whatsApp.origin}${whatsApp.pathname}`).toBe("https://wa.me/601100000101");
    expect(whatsApp.searchParams.get("text")).toBe(
      "Hi WG Detailing Kota Damansara, I'd like to ask about detailing my car.",
    );
    for (const name of ["Directions", "Call", "WhatsApp"]) expect(link(name).className).toMatch(/\bmin-h-11\b/);
  });

  it("lists every Branch on the contact card, each with its address, hours, status and links", async () => {
    await renderHome();
    const listed = within(branches())
      .getAllByRole("article")
      .map((card) => ({
        name: within(card).getByRole("heading").textContent,
        lines: [...card.querySelectorAll("p, li")].map((line) => line.textContent!.replace(/\s/g, " ")),
        links: within(card)
          .getAllByRole("link")
          .map((link) => `${link.textContent} ${link.getAttribute("href")!.split("?")[0]}`),
      }));
    expect(listed).toEqual([
      {
        name: "Cheras",
        lines: ["Open now", "Inside Shell Taman Connaught, Cheras", "Daily · 10 am–9 pm", "Walk-ins welcome"],
        links: [
          "Directions https://maps.example/cheras",
          "Call tel:+601100000202",
          "WhatsApp https://wa.me/601100000202",
        ],
      },
      {
        name: "Kota Damansara",
        lines: [
          "Opens Mon 9:30 am",
          "Jalan PJU 3/43, Kota Damansara",
          "Mon–Sat · 9:30 am–6 pm",
          "Sun · Closed",
          "Appointment recommended",
        ],
        links: ["Directions https://maps.example/kd", "Call tel:+601100000101", "WhatsApp https://wa.me/601100000101"],
      },
      {
        name: "Old Klang Road",
        lines: [
          "Open now",
          "Inside Shell 3rd Mile, Jalan Klang Lama",
          "Daily · 10 am–9 pm",
          "Walk-ins welcome",
          "No film work",
        ],
        links: [
          "Directions https://www.google.com/maps/search/",
          "Call tel:+601100000303",
          "WhatsApp https://wa.me/601100000303",
        ],
      },
    ]);
  });

  it("searches Maps for the address when a Branch has no map link", async () => {
    await renderHome();
    const directions = within(branch("Old Klang Road")).getByRole("link", { name: "Directions" });
    expect(directions.getAttribute("href")).toBe(
      "https://www.google.com/maps/search/?api=1&query=Inside%20Shell%203rd%20Mile%2C%20Jalan%20Klang%20Lama",
    );
  });

  it.each([
    [
      "ms",
      "Cawangan",
      "Arah",
      "Telefon",
      "Hai WG Detailing Cheras, saya ingin bertanya tentang detailing kereta saya.",
    ],
    ["zh-CN", "分行", "导航", "致电", "您好，WG Detailing 蕉赖，我想咨询汽车美容服务。"],
  ] as const)("names the Branch buttons in %s", async (locale, title, directions, call, message) => {
    await renderHome(locale);
    const cheras = within(screen.getByRole("region", { name: title })).getAllByRole("article")[0]!;
    expect(within(cheras).getByRole("link", { name: directions })).toBeTruthy();
    expect(within(cheras).getByRole("link", { name: call })).toBeTruthy();
    const whatsApp = new URL(within(cheras).getByRole("link", { name: "WhatsApp" }).getAttribute("href")!);
    expect(whatsApp.searchParams.get("text")).toBe(message);
  });

  it("says so when there are no Branches, and offers a retry when they can't be read", async () => {
    backend.on("GET /api/public/branches", { status: 200, body: { branches: [] } });
    await renderHome();
    expect(within(branches()).getByText("No branches to show")).toBeTruthy();
    cleanup();
    dataCache.clear();

    backend.on("GET /api/public/branches", problemReply("internal", 500));
    await renderHome();
    expect(within(within(branches()).getByRole("alert")).getByText("Trace ID: trace-0000")).toBeTruthy();
  });

  it("shows the problem in place of the open status when the clock can't be read, with a retry", async () => {
    backend.on("GET /api/public/clock", problemReply("internal", 500));
    await renderHome();
    const alert = within(branches()).getByRole("alert");
    expect(within(alert).getByText("Something went wrong on our side.")).toBeTruthy();
    expect(within(alert).getByText("Trace ID: trace-0000")).toBeTruthy();
    expect(within(branch("Cheras")).queryByText(/Open now|Opens|Closed/)).toBeNull();
    expect(within(branch("Cheras")).getByText(/^Daily · 10\sam–9\spm$/)).toBeTruthy();
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(router.refresh).toHaveBeenCalled();
  });
});

const goAhead = () => screen.getByRole("region", { name: "How would you like to go ahead?" });
const ways = () =>
  within(within(goAhead()).getByRole("radiogroup", { name: "How to go ahead" }))
    .getAllByRole("radio")
    .map((way) => way.textContent);
const goBy = (way: string) => fireEvent.click(within(goAhead()).getByRole("radio", { name: way }));

describe("the three ways to go ahead", () => {
  it("books in WG Club through the same hand-off, with what's picked so far", async () => {
    await renderHome();
    expect(ways()).toEqual(["Book in WG Club", "Request a quotation", "WhatsApp us"]);
    fireEvent.click(within(prices()).getByRole("radio", { name: /Large/ }));
    pick("Premium Car Wash");
    goBy("Book in WG Club");
    fireEvent.click(within(goAhead()).getByRole("button", { name: "Book in WG Club" }));
    const dialog = await screen.findByRole("dialog", { name: "Continue in WG Club" });
    expect(within(dialog).getByRole("link", { name: "Continue to WG Club" }).getAttribute("href")).toBe(
      "http://club.localhost:3000/book?size=L&services=premium_car_wash",
    );
  });

  it("requests a quotation through the Quotation hand-off for the Service picked", async () => {
    await renderHome();
    goBy("Request a quotation");
    const requests = within(goAhead()).getAllByRole("button");
    expect(requests.map((request) => request.textContent)).toEqual([
      "Partial PPFfrom RM 1,599Get a quote",
      "Full Car PPFfrom RM 2,999Get a quote",
      "Headlights & Side Mirrors PPFfrom RM 399Get a quote",
      "Window FilmGet a quote",
    ]);
    fireEvent.click(requests[1]!);
    const dialog = await screen.findByRole("dialog", { name: "Continue in WG Club" });
    expect(within(dialog).getByRole("group", { name: "Carried over · Quotation Request" })).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "Continue to WG Club" }).getAttribute("href")).toBe(
      "http://club.localhost:3000/quotes/new?service=full_ppf",
    );
  });

  it("messages a Branch on WhatsApp", async () => {
    await renderHome();
    goBy("WhatsApp us");
    expect(
      within(goAhead())
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      [
        "WhatsApp Cheras",
        "https://wa.me/601100000202?text=Hi%20WG%20Detailing%20Cheras%2C%20I'd%20like%20to%20ask%20about%20detailing%20my%20car.",
      ],
      [
        "WhatsApp Kota Damansara",
        "https://wa.me/601100000101?text=Hi%20WG%20Detailing%20Kota%20Damansara%2C%20I'd%20like%20to%20ask%20about%20detailing%20my%20car.",
      ],
      [
        "WhatsApp Old Klang Road",
        "https://wa.me/601100000303?text=Hi%20WG%20Detailing%20Old%20Klang%20Road%2C%20I'd%20like%20to%20ask%20about%20detailing%20my%20car.",
      ],
    ]);
  });

  it("offers only the ways the loaded data can finish", async () => {
    backend.on("GET /api/public/branches", problemReply("internal", 500));
    backend.on("GET /api/public/catalogue", problemReply("internal", 500));
    await renderHome();
    expect(ways()).toEqual(["Book in WG Club"]);
  });
});

const showroom = () => screen.getByRole("region", { name: "Cars for sale" });
const cards = () => within(within(showroom()).getByRole("list", { name: "Cars" })).getAllByRole("listitem");
const filterTo = (status: string) =>
  fireEvent.click(
    within(within(showroom()).getByRole("radiogroup", { name: "Status" })).getByRole("radio", { name: status }),
  );

describe("the Showroom", () => {
  it("shows three Available cars, then all of them on request", async () => {
    await renderHome();
    expect(within(showroom()).getByText("Wheelersgate Automotives, Kota Damansara")).toBeTruthy();
    expect(within(showroom()).getByRole("radio", { name: "Available" }).getAttribute("aria-checked")).toBe("true");
    expect(cards().map((c) => within(c).getByRole("link").textContent)).toEqual([
      "2022 Honda Civic 1.5 RS",
      "2023 Honda HR-V 1.5 V",
      "2021 Mercedes-Benz C200 Avantgarde",
    ]);

    fireEvent.click(within(showroom()).getByRole("button", { name: "Show all 4" }));
    expect(cards()).toHaveLength(4);
    expect(within(showroom()).queryByRole("button", { name: /^Show / })).toBeNull();
  });

  it("filters by status, and says so when none match", async () => {
    await renderHome();
    filterTo("Sold");
    expect(cards().map((c) => c.textContent)).toEqual([expect.stringContaining("Toyota Alphard")]);
    filterTo("Reserved");
    expect(within(showroom()).getByText("No cars here right now")).toBeTruthy();
    filterTo("All");
    expect(cards()).toHaveLength(3);
    expect(within(showroom()).getByRole("button", { name: "Show all 5" })).toBeTruthy();
  });

  it("shows each car's status, price and details, and links to its own page", async () => {
    await renderHome();
    filterTo("All");
    fireEvent.click(within(showroom()).getByRole("button", { name: "Show all 5" }));
    const [civic, , , macan, alphard] = cards();
    expect(within(civic!).getByRole("link").getAttribute("href")).toBe("/cars/0193b6c0-0000-7000-8000-000000008002");
    for (const text of ["Available", "RM 118,000", "41,000 km", "Sedan", "Automatic", "Ignite Red"]) {
      expect(within(civic!).getByText(text)).toBeTruthy();
    }
    expect(within(macan!).getByRole("link").getAttribute("href")).toBe("/cars/0193b6c0-0000-7000-8000-000000008003");
    expect(within(macan!).getByText("PDK")).toBeTruthy();
    expect(within(alphard!).getByRole("link").getAttribute("href")).toBe("/cars/0193b6c0-0000-7000-8000-000000008005");
    expect(within(alphard!).getByText("Sold")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("uses a car's own photo, and marks where one goes for a car without", async () => {
    await renderHome();
    const [civic, , c200] = cards();
    expect(c200!.querySelector("img")!.getAttribute("src")).toBe(
      `/api/public/listings/${LISTING.c200}/photos/0193b6c0-0000-7000-8000-000000008101`,
    );
    expect(within(c200!).queryByRole("img", { name: /^WG photo/ })).toBeNull();
    expect(within(civic!).getByRole("img", { name: "WG photo: this car, photo to come" })).toBeTruthy();
  });

  it("offers a retry when the cars can't be read", async () => {
    backend.on("GET /api/public/listings", problemReply("internal", 500));
    await renderHome();
    fireEvent.click(within(within(showroom()).getByRole("alert")).getByRole("button", { name: "Try again" }));
    expect(router.refresh).toHaveBeenCalled();
  });
});

describe("the hand-off and the rest of the page", () => {
  it("explains WG Club and shows what it carries over, priced again there", async () => {
    await renderHome();
    fireEvent.click(within(prices()).getByRole("radio", { name: /Medium/ }));
    fireEvent.click(within(step("Ceramic Coating")).getByRole("radio", { name: "Deep swirls" }));
    fireEvent.click(within(prices()).getByRole("checkbox", { name: /Leather seats/ }));
    fireEvent.click(within(tray()).getByRole("button", { name: "Book in WG Club" }));

    const dialog = await screen.findByRole("dialog", { name: "Continue in WG Club" });
    expect(
      within(dialog).getByText(
        "WG Club is WG Detailing's free member app, where you pick a branch and a time and every visit earns Points.",
      ),
    ).toBeTruthy();
    expect(
      within(dialog).getByText(
        "Next, sign in with your mobile number. One code also signs you up, and your picks come with you.",
      ),
    ).toBeTruthy();
    const carried = within(dialog).getByRole("group", { name: "Carried over · Medium" });
    expect(within(carried).getByText("Ceramic Coating · Deep swirls")).toBeTruthy();
    expect(within(carried).getByText("Fine Polish + Ceramic Coating")).toBeTruthy();
    expect(within(carried).getByText("Leather seats")).toBeTruthy();
    expect(within(carried).getByText("Leather Cleaning & Treatment")).toBeTruthy();
    expect(within(carried).getByText("Estimate RM 1,633")).toBeTruthy();
    expect(
      within(dialog).getByText(
        "Bookings of RM 300.00 or more take a RM 100.00 Deposit. Cancel or change at least 24 hours before and the Deposit is refunded. Later than that, it's kept.",
      ),
    ).toBeTruthy();
    expect(within(carried).getByText("Final price agreed when we inspect your car, before we start")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Continue in WG Club" })).toBeNull());
  });

  it("still carries the chosen size when no Service is picked", async () => {
    await renderHome();
    fireEvent.click(within(prices()).getByRole("radio", { name: /Large/ }));
    fireEvent.click(within(screen.getByRole("banner")).getByRole("button", { name: "Book" }));
    const dialog = await screen.findByRole("dialog", { name: "Continue in WG Club" });
    expect(within(dialog).queryByRole("group")).toBeNull();
    expect(within(dialog).getByText("Next, sign in with your mobile number. One code also signs you up.")).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "Continue to WG Club" }).getAttribute("href")).toBe(
      "http://club.localhost:3000/book?size=L",
    );
  });

  it("ends with the Booking Terms, Photo credits and the photo line, without the Branches over again", async () => {
    await renderHome();
    const contact = screen.getByRole("region", { name: "Contact" });
    expect(within(contact).queryByText("Cheras")).toBeNull();
    expect(within(contact).queryByRole("link", { name: "WhatsApp" })).toBeNull();
    expect(screen.getAllByRole("link", { name: "WhatsApp" })).toHaveLength(3);
    expect(within(contact).getByRole("link", { name: "Booking Terms" }).getAttribute("href")).toBe("/booking-terms");
    expect(within(contact).getByRole("link", { name: "Photo credits" }).getAttribute("href")).toBe("/credits");
    expect(
      within(contact).getByText("Photos borrowed from WG Detailing's Instagram and website for this concept demo."),
    ).toBeTruthy();
  });

  it("loads behind a skeleton shaped like the page", async () => {
    const { default: Loading } = await import("@/app/root/(site)/loading");
    renderInApp(<Loading />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
  });

  it("reads in 中文", async () => {
    await renderHome("zh-CN");
    expect(screen.getByRole("heading", { level: 1, name: "日常用车的高端护理" })).toBeTruthy();
    const bay = screen.getByRole("region", { name: "您的车需要什么？" });
    expect(within(bay).getByRole("radio", { name: /中型/ })).toHaveProperty("checked", false);
    const lasting = within(bay).getByRole("group", { name: "陶瓷镀膜" });
    expect(within(lasting).getByText("持久光泽")).toBeTruthy();
    expect(within(lasting).queryByRole("button", { description: "RM 792" })).toBeTruthy();
    fireEvent.click(within(lasting).getByRole("button", { name: "选择" }));
    expect(
      within(screen.getByRole("region", { name: "估价" })).getByText("车型：尚未选择 · 显示的是中型的价格"),
    ).toBeTruthy();
    expect(within(bay).getByRole("checkbox", { name: /真皮座椅/ })).toBeTruthy();
    const cheras = within(screen.getByRole("region", { name: "分行" })).getByRole("article", { name: "蕉赖" });
    expect(within(cheras).getByText("营业中")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "在售车辆" })).getByRole("radio", { name: "在售" })).toBeTruthy();

    fireEvent.click(within(screen.getByRole("banner")).getByRole("button", { name: "预约" }));
    const dialog = await screen.findByRole("dialog", { name: "在 WG Club 继续" });
    expect(
      within(dialog).getByText("WG Club 是 WG Detailing 的免费会员应用，在这里选择分行和时间，每次到店都能赚积分。"),
    ).toBeTruthy();
  });
});
