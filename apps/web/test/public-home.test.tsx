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
} from "./support/public-site";
import { renderInApp } from "./support/render";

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
  vi.clearAllMocks();
  setTestEnv({ BACKEND_URL: backend.url });
  backend.on("GET /api/public/catalogue", { status: 200, body: catalogueBody() });
  backend.on("GET /api/public/branches", { status: 200, body: BRANCHES_BODY });
  backend.on("GET /api/public/listings", { status: 200, body: LISTINGS_BODY });
  backend.on("GET /api/public/clock", { status: 200, body: clockAt("2026-12-12", "19:30") });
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
    const reads = ["catalogue", "branches", "listings", "clock"].flatMap((r) =>
      backend.callsTo(`GET /api/public/${r}`),
    );
    expect(reads).toHaveLength(4);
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
    expect(within(nav).getByRole("link", { name: "Prices" }).getAttribute("href")).toBe("#prices");
    expect(within(nav).getByRole("link", { name: "Branches" }).getAttribute("href")).toBe("#branches");
    expect(within(nav).getByRole("link", { name: "Cars (Wheelersgate)" }).getAttribute("href")).toBe("#showroom");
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
      "Cleanfrom RM 24",
      "Clean + beadingfrom RM 60",
      "Gloss backfrom RM 231",
      "Gloss that lastsfrom RM 662",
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
    expect(tile("Clean").textContent).toContain("from RM 22");
    expect(tile("Gloss back").textContent).toContain("from RM 340");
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
    expect(tile("Gloss that lasts").getAttribute("href")).toBe("#size");
    fireEvent.click(tile("Gloss that lasts"));
    expect(within(step("Gloss that lasts")).getByRole("button", { name: "Chosen" })).toBeTruthy();
    expect(tile("Gloss that lasts").textContent).toContain("Chosen");
    expect(within(tray()).getByText("RM 792")).toBeTruthy();
    expect((await handedOff()).searchParams.get("services")).toBe("basic_polish,ceramic_coating");
    await closeHandoff();

    // a second press keeps it, and another tile takes its place
    fireEvent.click(tile("Gloss that lasts"));
    expect(within(tray()).getByText("RM 792")).toBeTruthy();
    fireEvent.click(tile("Clean"));
    expect(within(tray()).getByText("RM 31")).toBeTruthy();
    expect(within(step("Gloss that lasts")).getByRole("button", { name: "Choose" })).toBeTruthy();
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
    pick("Clean");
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
    pick("Clean");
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
    fireEvent.click(within(step("Gloss that lasts")).getByRole("radio", { name: "Deep swirls" }));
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
    expect(within(lasting!).getByText("Gloss that lasts · Deep swirls")).toBeTruthy();
    expect(within(lasting!).getByText("Fine Polish + Ceramic Coating")).toBeTruthy();
    expect(within(lasting!).getByText("RM 1,052")).toBeTruthy();
    expect(within(leather!).getByText("Leather seats")).toBeTruthy();
    expect(within(leather!).getByText("Leather Cleaning & Treatment")).toBeTruthy();
    expect(within(leather!).getByText("RM 581")).toBeTruthy();
  });

  it("takes a line off and unpicks its tile with the line's remove button", async () => {
    await renderHome();
    pick("Clean + beading");
    const leather = within(prices()).getByRole("checkbox", { name: /Leather seats/ });
    fireEvent.click(leather);
    openTray();

    fireEvent.click(within(tray()).getByRole("button", { name: "Remove Clean + beading" }));
    expect(within(step("Clean + beading")).getByRole("button", { name: "Choose" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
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
    expect(priced("Clean", "RM 31")).toBeTruthy();
    expect(priced("Clean + beading", "RM 72")).toBeTruthy();
    expect(priced("Gloss back", "RM 261")).toBeTruthy();
    expect(priced("Gloss that lasts", "RM 792")).toBeTruthy();
    expect(within(step("Gloss that lasts")).getByRole("img", { name: "Shine 4 of 4" })).toBeTruthy();

    fireEvent.click(within(step("Gloss that lasts")).getByRole("radio", { name: "Deep swirls" }));
    expect(priced("Gloss that lasts", "RM 1,052")).toBeTruthy();

    fireEvent.click(within(prices()).getByRole("radio", { name: /^XL/ }));
    expect(priced("Clean", "RM 41")).toBeTruthy();
    expect(priced("Gloss that lasts", "RM 1,512")).toBeTruthy();
  });

  it("picks a card by its swirl level or anywhere on it, and keeps each card's own level", async () => {
    await renderHome();
    const chosen = (name: string) =>
      within(step(name))
        .getByRole("button", { name: /^Choose$|^Chosen$/ })
        .getAttribute("aria-pressed");
    expect(within(step("Gloss back")).getByText("Not sure? We check at Inspect.")).toBeTruthy();

    fireEvent.click(within(step("Gloss back")).getByRole("radio", { name: "Deep swirls" }));
    expect(chosen("Gloss back")).toBe("true");
    expect(priced("Gloss back", "RM 521")).toBeTruthy();
    expect(priced("Gloss that lasts", "RM 792")).toBeTruthy();

    // the level already lit picks the card too
    fireEvent.click(within(step("Gloss that lasts")).getByRole("radio", { name: "Light swirls" }));
    expect(chosen("Gloss that lasts")).toBe("true");
    expect(chosen("Gloss back")).toBe("false");
    expect(priced("Gloss back", "RM 521")).toBeTruthy();

    fireEvent.click(within(step("Clean")).getByText("Wheels and tyres"));
    expect(chosen("Clean")).toBe("true");
    fireEvent.click(within(step("Clean")).getByText("Wheels and tyres"));
    expect(chosen("Clean")).toBe("true");
  });

  it.each([
    ["Clean", null, "premium_car_wash"],
    ["Clean + beading", null, "premium_car_wash,hydro_sealant"],
    ["Gloss back", "Light swirls", "basic_polish"],
    ["Gloss back", "Deep swirls", "fine_polish"],
    ["Gloss that lasts", "Light swirls", "basic_polish,ceramic_coating"],
    ["Gloss that lasts", "Deep swirls", "fine_polish,ceramic_coating"],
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
    pick("Clean");
    pick("Gloss that lasts");
    expect(within(step("Clean")).getByRole("button", { name: "Choose" }).getAttribute("aria-pressed")).toBe("false");
    const chosen = within(step("Gloss that lasts")).getByRole("button", { name: "Chosen" });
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
    expect(within(tray()).getByText("Confirmed at check-in")).toBeTruthy();
    expect((await handedOff()).searchParams.get("services")).toBe(
      "basic_polish,ceramic_coating,leather_cleaning,headlight_restoration",
    );
  });

  it("takes the estimate tray away once nothing is picked, with booking as its only button", async () => {
    await renderHome();
    expect(screen.queryByRole("region", { name: "Estimate" })).toBeNull();
    pick("Clean");
    expect(
      within(tray())
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Estimate · 1 pick", "Book in WG Club"]);
    pick("Clean");
    expect(screen.queryByRole("region", { name: "Estimate" })).toBeNull();
  });

  it("never offers an add-on on its own, or a step the catalogue can't price", async () => {
    backend.on("GET /api/public/catalogue", {
      status: 200,
      body: catalogueBody(CATALOGUE_SERVICES.filter((s) => s.code !== "hydro_sealant")),
    });
    await renderHome();
    expect(within(prices()).queryByRole("group", { name: "Clean + beading" })).toBeNull();
    expect(within(prices()).getByRole("group", { name: "Clean" })).toBeTruthy();
    for (const name of ["Inside", "Fix a problem"]) {
      const offered = within(within(prices()).getByRole("group", { name })).getAllByRole("checkbox");
      expect(offered.map(label).join()).not.toMatch(/Ceramic|Sealant/);
    }
  });

  it("hands PPF and window film over as a Quotation Request for that Service, with the catalogue's from price", async () => {
    await renderHome();
    pick("Clean");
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
    expect(within(carried).queryByText(/Clean|Estimate/)).toBeNull();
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
    expect(cards().map((c) => within(c).getByRole("button").textContent)).toEqual([
      expect.stringContaining("2022 Honda Civic 1.5 RS"),
      expect.stringContaining("2023 Honda HR-V 1.5 V"),
      expect.stringContaining("2021 Mercedes-Benz C200 Avantgarde"),
    ]);
    expect(within(cards()[0]!).getByText("RM 118,000")).toBeTruthy();
    expect(within(cards()[0]!).getByText("41,000 km")).toBeTruthy();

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

  it("opens a car in a drawer with its details and photo", async () => {
    await renderHome();
    fireEvent.click(within(showroom()).getByRole("button", { name: /C200/ }));
    const drawer = await screen.findByRole("dialog", { name: "2021 Mercedes-Benz C200 Avantgarde" });
    expect(within(drawer).getByText("Available")).toBeTruthy();
    expect(within(drawer).getByText("RM 168,800")).toBeTruthy();
    expect(within(drawer).getByText("38,000 km")).toBeTruthy();
    expect(within(drawer).getByText("Sedan")).toBeTruthy();
    expect(within(drawer).getByText("Obsidian Black")).toBeTruthy();
    expect(within(drawer).getByText("Automatic")).toBeTruthy();
    const photo = within(drawer).getByRole("img", { name: "2021 Mercedes-Benz C200 Avantgarde" });
    expect(photo.getAttribute("src")).toMatch(/^\/api\/public\/listings\/[0-9a-f-]{36}\/photos\/[0-9a-f-]{36}$/);
    expect(within(drawer).getByText("Buyers join WG Club with Points and a Ceramic Coating Voucher.")).toBeTruthy();
    expect(within(drawer).getByRole("link", { name: "Link to this car" }).getAttribute("href")).toBe(
      `/cars/${LISTING.c200}`,
    );
  });

  it("puts WhatsApp, Call and the showroom's address with Directions right under the price", async () => {
    await renderHome();
    fireEvent.click(within(showroom()).getByRole("button", { name: /C200/ }));
    const drawer = await screen.findByRole("dialog", { name: "2021 Mercedes-Benz C200 Avantgarde" });
    const link = (name: string) => within(drawer).getByRole("link", { name });

    const message = `Hi Wheelersgate Automotives, I'm interested in the 2021 Mercedes-Benz C200 Avantgarde: http://localhost:3000/cars/${LISTING.c200}`;
    expect(link("WhatsApp about this car").getAttribute("href")).toBe(
      `https://wa.me/601100009001?text=${encodeURIComponent(message)}`,
    );
    expect(link("Call").getAttribute("href")).toBe("tel:+601100009001");
    expect(within(drawer).getByText("1, Jalan Contoh 7/1, Kota Damansara")).toBeTruthy();
    // no map link saved, so a search for the address
    expect(link("Directions").getAttribute("href")).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent("1, Jalan Contoh 7/1, Kota Damansara")}`,
    );
    for (const name of ["WhatsApp about this car", "Call", "Directions"]) {
      expect(link(name).className).toMatch(/\bmin-h-11\b/);
    }
    expect(
      inReadingOrder([
        within(drawer).getByText("RM 168,800"),
        link("WhatsApp about this car"),
        link("Call"),
        link("Directions"),
        within(drawer).getByText("Mileage"),
        within(drawer).getByRole("form", { name: "Ask about this car" }),
      ]),
    ).toBe(true);
  });

  it("keeps only the Enquiry form when the showroom has no phone and address yet", async () => {
    backend.on("GET /api/public/listings", {
      status: 200,
      body: { listings: LISTINGS_BODY.listings.map((l) => ({ ...l, showroom: null })) },
    });
    await renderHome();
    fireEvent.click(within(showroom()).getByRole("button", { name: /Civic/ }));
    const drawer = await screen.findByRole("dialog", { name: "2022 Honda Civic 1.5 RS" });
    expect(within(drawer).queryByRole("link", { name: "WhatsApp about this car" })).toBeNull();
    expect(within(drawer).queryByRole("link", { name: "Call" })).toBeNull();
    expect(within(drawer).queryByRole("link", { name: "Directions" })).toBeNull();
    expect(within(drawer).getByRole("form", { name: "Ask about this car" })).toBeTruthy();
  });

  it("sends an Enquiry, checking the name and number first and leaving the rest to the server", async () => {
    backend.on("POST /api/public/enquiries", { status: 201, body: { name: "Aisyah" } });
    await renderHome();
    fireEvent.click(within(showroom()).getByRole("button", { name: /Civic/ }));
    const drawer = await screen.findByRole("dialog", { name: "2022 Honda Civic 1.5 RS" });
    const form = within(drawer).getByRole("form", { name: "Ask about this car" });
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));
    expect(await within(form).findByText("Enter your name so the sales team knows who to ask for.")).toBeTruthy();
    expect(backend.callsTo("POST /api/public/enquiries")).toHaveLength(0);

    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "Aisyah" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Mobile number" }), {
      target: { value: "011-0000 1234" },
    });
    fireEvent.click(within(form).getByRole("checkbox", { name: "I'd like a test drive" }));
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));
    expect(
      await within(drawer).findByText("Thanks, Aisyah. Wheelersgate Automotives will reply on WhatsApp."),
    ).toBeTruthy();
    expect(backend.callsTo("POST /api/public/enquiries").map((c) => c.body)).toEqual([
      { listingId: LISTING.civic, name: "Aisyah", phone: "011-0000 1234", wantsTestDrive: true },
    ]);
  });

  it("shows the server's answer when it refuses the number", async () => {
    backend.on("POST /api/public/enquiries", problemReply("invalid-phone", 422));
    await renderHome();
    fireEvent.click(within(showroom()).getByRole("button", { name: /Civic/ }));
    const form = within(await screen.findByRole("dialog", { name: /Civic/ })).getByRole("form");
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "Aisyah" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Mobile number" }), {
      target: { value: "011-0000 1234" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));
    expect(await within(form).findByText("Enter a Malaysian mobile number, like 011-0000 0000.")).toBeTruthy();
  });

  it("has no Enquiry form for a sold car", async () => {
    await renderHome();
    filterTo("Sold");
    fireEvent.click(within(showroom()).getByRole("button", { name: /Alphard/ }));
    const drawer = await screen.findByRole("dialog", { name: "2021 Toyota Alphard 2.5 SC" });
    expect(within(drawer).getByText("Sold")).toBeTruthy();
    expect(within(drawer).queryByRole("form")).toBeNull();
    expect(within(drawer).queryByRole("link", { name: "WhatsApp about this car" })).toBeNull();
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
    fireEvent.click(within(step("Gloss that lasts")).getByRole("radio", { name: "Deep swirls" }));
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
    expect(within(carried).getByText("Gloss that lasts · Deep swirls")).toBeTruthy();
    expect(within(carried).getByText("Fine Polish + Ceramic Coating")).toBeTruthy();
    expect(within(carried).getByText("Leather seats")).toBeTruthy();
    expect(within(carried).getByText("Leather Cleaning & Treatment")).toBeTruthy();
    expect(within(carried).getByText("Estimate RM 1,633")).toBeTruthy();
    expect(within(carried).getByText("Confirmed at check-in")).toBeTruthy();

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
    const lasting = within(bay).getByRole("group", { name: "持久光泽" });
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
