// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ListingsScreen } from "@/components/showroom/listings";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import { C200, LISTING_PHOTO, NEW_LISTING, accordListing, listingBody, myt } from "./support/showroom";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/showroom/listings" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const C200_PHOTO = {
  id: LISTING_PHOTO,
  url: `https://bucket.example.test/clean/${LISTING_PHOTO}.webp`,
  expiresAt: myt("2026-12-12", "10:05"),
};

const listings = (rows: Record<string, unknown>[]) =>
  backend.on("GET /api/admin/showroom/listings", { status: 200, body: { listings: rows } });

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  listings([accordListing(), listingBody({ photos: [C200_PHOTO] })]);
});

const card = async (name: RegExp) => {
  const heading = await screen.findByRole("heading", { name });
  return heading.closest("article")!;
};

describe("the Listings page", () => {
  it("lists each car with its price, details, photos and status, with a way to sell the ones for sale", async () => {
    renderInApp(<ListingsScreen />);
    const c200 = await card(/C200/);
    expect(within(c200).getByRole("heading", { name: "2021 Mercedes-Benz C200 Avantgarde" })).toBeTruthy();
    expect(within(c200).getByText(/^RM\s168,800\.00$/)).toBeTruthy();
    expect(within(c200).getByText("38,000 km · Sedan · Automatic · Obsidian Black")).toBeTruthy();
    expect(within(c200).getByText("Available")).toBeTruthy();
    expect(within(c200).getByRole("img", { name: "Photo 1 of 1" }).getAttribute("src")).toBe(C200_PHOTO.url);
    expect(within(c200).getByRole("link", { name: "Sell this car" }).getAttribute("href")).toBe(
      `/showroom/sell?listing=${C200}`,
    );

    const accord = await card(/Accord/);
    expect(within(accord).getByText("Sold")).toBeTruthy();
    expect(within(accord).queryByRole("link", { name: "Sell this car" })).toBeNull();
    expect(within(accord).queryAllByRole("button")).toEqual([]);
  });

  it("adds a car as a draft, with its details and description in each language", async () => {
    const added = listingBody({ id: NEW_LISTING, status: "draft", published: false });
    backend.on("POST /api/admin/showroom/listings", () => {
      listings([accordListing(), listingBody(), added]);
      return { status: 201, body: added };
    });
    renderInApp(<ListingsScreen />);
    await card(/C200/);
    fireEvent.click(screen.getByRole("button", { name: "Add a car" }));

    const form = screen.getByRole("form", { name: "Add a car" });
    const type = (name: string, value: string) =>
      fireEvent.change(within(form).getByRole("textbox", { name }), { target: { value } });
    type("Make", "Toyota");
    type("Model", "Alphard 2.5 SC");
    type("Year", "2020");
    type("Colour", "White Pearl");
    fireEvent.click(within(form).getByRole("radio", { name: "XL" }));
    type("Price (RM)", "245000");
    type("Mileage (km)", "61000");
    type("Body", "MPV");
    type("Transmission", "Automatic");
    type("Description (English)", "Seven seats, pilot chairs.");
    type("Description (中文, optional)", "七座，航空座椅。");
    fireEvent.click(within(form).getByRole("button", { name: "Add car" }));

    expect(await screen.findByText("Added as a draft. Put it up for sale when it's ready.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/showroom/listings").map((c) => c.body)).toEqual([
      {
        vehicle: { make: "Toyota", model: "Alphard 2.5 SC", year: 2020, colour: "White Pearl", sizeClass: "XL" },
        priceSen: 24500000,
        mileageKm: 61000,
        body: "MPV",
        transmission: "Automatic",
        description: { en: "Seven seats, pilot chairs.", "zh-CN": "七座，航空座椅。" },
      },
    ]);
    expect(await screen.findAllByRole("article")).toHaveLength(3);
  });
});
