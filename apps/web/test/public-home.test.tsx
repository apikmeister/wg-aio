// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { setTestEnv } from "./support/env";
import { startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { BRANCHES_BODY, CATALOGUE_SERVICES, LISTINGS_BODY, catalogueBody, clockAt } from "./support/public-site";
import { renderInApp } from "./support/render";

const request = vi.hoisted(() => ({ locale: "en" }));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (name: string) => ({ "x-wg-client-ip": "203.0.113.7" })[name] ?? null }),
  cookies: async () => ({ get: () => undefined, has: () => false }),
}));
vi.mock("next-intl/server", () => ({ getLocale: async () => request.locale }));

// the framework's data cache, kept for the life of a test
const dataCache = vi.hoisted(() => new Map<string, unknown>());
vi.mock("next/cache", () => ({
  unstable_cache:
    <A extends unknown[], R>(fn: (...args: A) => Promise<R>, keyParts: string[] = []) =>
    async (...args: A) => {
      const key = JSON.stringify([keyParts, args]);
      if (!dataCache.has(key)) dataCache.set(key, await fn(...args));
      return dataCache.get(key) as R;
    },
}));

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/" }));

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
  dataCache.clear();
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
  it("leads with WG's tagline, the three Branches and the two ways in", async () => {
    await renderHome();
    expect(screen.getByRole("heading", { level: 1, name: "Premium care for everyday cars" })).toBeTruthy();
    expect(screen.getByText("Kota Damansara, Cheras and Old Klang Road.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "See prices for my car" }).getAttribute("href")).toBe("#prices");
    expect(screen.getByRole("link", { name: "Cars for sale" }).getAttribute("href")).toBe("#showroom");
  });

  it("links the page's sections, and offers the language, the theme and Book", async () => {
    await renderHome();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Prices" }).getAttribute("href")).toBe("#prices");
    expect(within(nav).getByRole("link", { name: "Branches" }).getAttribute("href")).toBe("#branches");
    expect(within(nav).getByRole("link", { name: "Cars (Wheelersgate)" }).getAttribute("href")).toBe("#showroom");
    const header = screen.getByRole("banner");
    expect(within(header).getByRole("button", { name: /Language/ })).toBeTruthy();
    expect(within(header).getByRole("button", { name: "Switch to dark mode" })).toBeTruthy();

    fireEvent.click(within(header).getByRole("button", { name: "Book" }));
    expect(await screen.findByRole("dialog", { name: "Continue in WG Club" })).toBeTruthy();
  });

  it("opens WG Club through the same hand-off dialog", async () => {
    await renderHome();
    fireEvent.click(within(screen.getByRole("navigation", { name: "Main" })).getByRole("button", { name: "WG Club" }));
    expect(await screen.findByRole("dialog", { name: "Continue in WG Club" })).toBeTruthy();
  });

  it("folds the nav into a menu on a phone", async () => {
    await renderHome();
    const toggle = screen.getByRole("button", { name: "Menu" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const menu = screen.getByRole("navigation", { name: "Menu" });
    expect(within(menu).getByRole("link", { name: "Branches" })).toBeTruthy();
    expect(within(menu).getByRole("button", { name: /Language/ })).toBeTruthy();

    fireEvent.click(within(menu).getByRole("link", { name: "Branches" }));
    expect(screen.queryByRole("navigation", { name: "Menu" })).toBeNull();
  });
});

const prices = () => screen.getByRole("region", { name: "What does your car need?" });
const step = (name: string) => within(prices()).getByRole("group", { name });
const bigPrice = (name: string) => within(step(name)).getByTestId("step-price").textContent;
const pick = (name: string) => fireEvent.click(within(step(name)).getByRole("button", { name: /^Choose$|^Chosen$/ }));
const label = (input: HTMLElement) => input.closest("label")?.textContent;

// the WG Club link the hand-off dialog offers once the tray's button is pressed
async function handedOff() {
  const tray = screen.getByRole("region", { name: "Estimate" });
  fireEvent.click(within(tray).getByRole("button", { name: "Book in WG Club" }));
  const dialog = await screen.findByRole("dialog", { name: "Continue in WG Club" });
  return new URL(within(dialog).getByRole("link", { name: "Continue to WG Club" }).getAttribute("href")!);
}

describe("the prices", () => {
  it("asks for the car's size first, as plate tiles the arrow keys move through", async () => {
    await renderHome();
    const sizes = within(prices()).getByRole("radiogroup", { name: "Car size" });
    const tiles = within(sizes).getAllByRole("radio");
    expect(tiles.map((t) => t.getAttribute("value"))).toEqual(["S", "M", "L", "XL"]);
    expect(within(sizes).getByRole("radio", { name: /Medium/ })).toHaveProperty("checked", true);
    expect(within(sizes).getByText("Civic, Vios")).toBeTruthy();

    fireEvent.keyDown(within(sizes).getByRole("radio", { name: /Medium/ }), { key: "ArrowRight" });
    expect(within(sizes).getByRole("radio", { name: /Large/ })).toHaveProperty("checked", true);
    fireEvent.keyDown(within(sizes).getByRole("radio", { name: /Large/ }), { key: "ArrowLeft" });
    fireEvent.keyDown(within(sizes).getByRole("radio", { name: /Medium/ }), { key: "ArrowLeft" });
    expect(within(sizes).getByRole("radio", { name: /Small/ })).toHaveProperty("checked", true);
  });

  it("prices the four Outside steps for the chosen size from the catalogue", async () => {
    await renderHome();
    expect(within(prices()).getByRole("group", { name: "Outside" })).toBeTruthy();
    expect(bigPrice("Clean")).toBe("RM 31");
    expect(bigPrice("Clean + beading")).toBe("RM 72");
    expect(bigPrice("Gloss back")).toBe("RM 261");
    expect(bigPrice("Gloss that lasts")).toBe("RM 792");
    expect(within(step("Gloss that lasts")).getByRole("img", { name: "Shine 4 of 4" })).toBeTruthy();

    fireEvent.click(within(step("Gloss back")).getByRole("radio", { name: "Deep swirls" }));
    expect(bigPrice("Gloss back")).toBe("RM 521");
    expect(bigPrice("Gloss that lasts")).toBe("RM 1,052");

    fireEvent.click(within(prices()).getByRole("radio", { name: /^XL/ }));
    expect(bigPrice("Clean")).toBe("RM 41");
    expect(bigPrice("Gloss that lasts")).toBe("RM 1,512");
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
    if (swirls) fireEvent.click(within(step(name)).getByRole("radio", { name: swirls }));
    pick(name);
    const link = await handedOff();
    expect(link.origin + link.pathname).toBe("http://club.localhost:3000/book");
    expect([...link.searchParams.keys()]).toEqual(["size", "services"]);
    expect(link.searchParams.get("size")).toBe("M");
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

    const tray = screen.getByRole("region", { name: "Estimate" });
    expect(within(tray).getByText("Estimate · 4 services")).toBeTruthy();
    // 261 + 531 + 581 + 241, shown and never sent
    expect(within(tray).getByText("RM 1,614")).toBeTruthy();
    expect(within(tray).getByText("Confirmed at check-in")).toBeTruthy();
    expect((await handedOff()).searchParams.get("services")).toBe(
      "basic_polish,ceramic_coating,leather_cleaning,headlight_restoration",
    );
  });

  it("clears the estimate tray", async () => {
    await renderHome();
    expect(screen.queryByRole("region", { name: "Estimate" })).toBeNull();
    pick("Clean");
    fireEvent.click(within(screen.getByRole("region", { name: "Estimate" })).getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("region", { name: "Estimate" })).toBeNull();
    expect(within(step("Clean")).getByRole("button", { name: "Choose" }).getAttribute("aria-pressed")).toBe("false");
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

  it("links PPF and window film to a Quotation, with the catalogue's from price", async () => {
    await renderHome();
    const film = within(prices()).getByRole("group", { name: "PPF and window film" });
    const links = within(film).getAllByRole("link");
    expect(links.map((l) => l.textContent)).toEqual([
      "Partial PPFfrom RM 1,599Get a quote",
      "Full Car PPFfrom RM 2,999Get a quote",
      "Headlights & Side Mirrors PPFfrom RM 399Get a quote",
      "Window FilmGet a quote",
    ]);
    for (const link of links) expect(link.getAttribute("href")).toBe("http://club.localhost:3000/quotes/new");
  });

  it("keeps the full price list behind a disclosure, with the chosen size lit", async () => {
    await renderHome();
    fireEvent.click(within(prices()).getByRole("button", { name: "Full price list" }));
    const table = within(prices()).getByRole("table");
    const headers = () =>
      within(table)
        .getAllByRole("columnheader")
        .map((h) => h.textContent);
    expect(headers()).toEqual(["Service", "S", "M your size", "L", "XL"]);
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
});
