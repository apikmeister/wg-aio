// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ListingsScreen } from "@/components/showroom/listings";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import { choose } from "./support/settings";
import {
  C200,
  LISTING_PHOTO,
  NEW_LISTING,
  accordListing,
  carSpecs,
  civicListing,
  listingBody,
  myt,
} from "./support/showroom";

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

const NEW_PHOTO = "0193b6c0-0000-7000-8000-000000005502";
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

// opens a card's More menu and lists what's in it
const moreFor = async (article: HTMLElement) => {
  fireEvent.click(within(article).getByRole("button", { name: "More" }));
  const menu = await screen.findByRole("menu");
  return within(menu)
    .getAllByRole("menuitem")
    .map((i) => i.textContent);
};

describe("the Listings page", () => {
  it("leads on to the Enquiries and to recording a sale", async () => {
    renderInApp(<ListingsScreen />);
    const showroom = await screen.findByRole("navigation", { name: "Showroom" });
    expect(
      within(showroom)
        .getAllByRole("link")
        .map((l) => [l.textContent, l.getAttribute("href")]),
    ).toEqual([
      ["Enquiries", "/showroom/enquiries"],
      ["Record a sale", "/showroom/sell"],
    ]);
  });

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
    // an empty frame keeps the cards lined up when there's no photo
    expect(within(accord).getByRole("img", { name: "No photo yet" })).toBeTruthy();
  });

  it("says how long a car has been listed and when its price was cut", async () => {
    listings([listingBody({ wasPriceSen: 17880000, priceCutOn: "2026-12-05" }), civicListing({ daysListed: 0 })]);
    renderInApp(<ListingsScreen />);
    expect(
      within(await card(/C200/)).getByText(/^Listed 24 days ago · cut from RM\s178,800\.00 on Sat,? 5 Dec$/),
    ).toBeTruthy();
    expect(within(await card(/Civic/)).getByText("Listed today")).toBeTruthy();
  });

  it("finds a car by any of its words, and sorts by price or by days listed", async () => {
    listings([
      civicListing({ daysListed: 3 }),
      listingBody(),
      civicListing({ id: NEW_LISTING, status: "draft", daysListed: null, priceSen: 100 }),
    ]);
    renderInApp(<ListingsScreen />);
    await card(/C200/);
    const titles = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(titles()[0]).toContain("Civic");
    fireEvent.click(screen.getByRole("button", { name: /^Cheapest first/ }));
    fireEvent.click(await screen.findByRole("option", { name: "Listed longest" }));
    expect(titles()[0]).toContain("C200");

    const search = screen.getByRole("searchbox", { name: "Make, model, year or colour" });
    fireEvent.change(search, { target: { value: "grey honda 2022" } });
    expect(titles()).toHaveLength(2);
    fireEvent.change(search, { target: { value: "vellfire" } });
    expect(screen.getByText("No car matches")).toBeTruthy();
  });

  it("sells a reserved car without putting it back on sale first", async () => {
    listings([civicListing({ status: "reserved" })]);
    renderInApp(<ListingsScreen />);
    const civic = await card(/Civic/);
    expect(within(civic).getByText("Reserved")).toBeTruthy();
    expect(within(civic).getByRole("link", { name: "Sell this car" }).getAttribute("href")).toMatch(
      /^\/showroom\/sell\?listing=/,
    );
  });

  it("adds a car as a draft, with its details and description in each language", { timeout: 20_000 }, async () => {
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
    fireEvent.click(within(form).getByRole("radio", { name: "MPV" }));
    fireEvent.click(within(form).getByRole("radio", { name: "Automatic" }));
    type("Description (English)", "Seven seats, pilot chairs.");
    type("Description (中文, optional)", "七座，航空座椅。");
    fireEvent.click(within(form).getByRole("button", { name: "Add car" }));

    expect(await screen.findByText("Added as a draft. Put it up for sale when it's ready.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/showroom/listings").map((c) => c.body)).toEqual([
      {
        vehicle: { make: "Toyota", model: "Alphard 2.5 SC", year: 2020, colour: "White Pearl", sizeClass: "XL" },
        priceSen: 24500000,
        mileageKm: 61000,
        body: "mpv",
        transmission: "automatic",
        description: { en: "Seven seats, pilot chairs.", "zh-CN": "七座，航空座椅。" },
        specs: carSpecs(),
      },
    ]);
    expect(await screen.findAllByRole("article")).toHaveLength(3);
  });

  it(
    "sends a recond car's import details and ticked features, and drops them once it's used",
    { timeout: 20_000 },
    async () => {
      backend.on("POST /api/admin/showroom/listings", { status: 201, body: listingBody({ id: NEW_LISTING }) });
      renderInApp(<ListingsScreen />);
      await card(/C200/);
      fireEvent.click(screen.getByRole("button", { name: "Add a car" }));

      const form = screen.getByRole("form", { name: "Add a car" });
      const type = (name: string, value: string) =>
        fireEvent.change(within(form).getByRole("textbox", { name }), { target: { value } });
      type("Make", "Porsche");
      type("Model", "Macan");
      type("Variant (optional)", "2.0 PDK");
      type("Year", "2020");
      type("Colour", "Gentian Blue");
      fireEvent.click(within(form).getByRole("radio", { name: "Large" }));
      type("Price (RM)", "398000");
      type("Mileage (km)", "33000");
      fireEvent.click(within(form).getByRole("radio", { name: "SUV" }));
      fireEvent.click(within(form).getByRole("radio", { name: "Automatic" }));
      type("Description (English)", "One owner in Malaysia.");

      expect(within(form).queryByRole("textbox", { name: "Auction grade" })).toBeNull();
      fireEvent.click(within(form).getByRole("radio", { name: "Recond" }));
      await choose(form, "Imported from", "Japan");
      type("Auction grade", "4.5");
      type("Engine (cc)", "1984");
      type("Previous owners", "0");
      await choose(form, "Drive", "All-wheel");
      fireEvent.click(within(form).getByRole("checkbox", { name: "Sunroof" }));
      fireEvent.click(within(form).getByRole("checkbox", { name: "Reverse camera" }));
      type("Other features (English)", "Sport Chrono package");
      fireEvent.click(within(form).getByRole("button", { name: "Add car" }));

      await vi.waitFor(() => expect(backend.callsTo("POST /api/admin/showroom/listings")).toHaveLength(1));
      expect(backend.callsTo("POST /api/admin/showroom/listings")[0]?.body).toMatchObject({
        vehicle: { make: "Porsche", model: "Macan", year: 2020 },
        body: "suv",
        specs: carSpecs({
          variant: "2.0 PDK",
          condition: "recond",
          engineCc: 1984,
          owners: 0,
          drive: "awd",
          importCountry: "JP",
          auctionGrade: "4.5",
          features: ["reverse_camera", "sunroof"],
          featuresOther: { en: "Sport Chrono package" },
        }),
      });
    },
  );

  it("sends a used car with no import details, even after Recond was picked and filled in", async () => {
    backend.on("PATCH /api/admin/showroom/listings/{id}", { status: 200, body: listingBody() });
    renderInApp(<ListingsScreen />);
    fireEvent.click(within(await card(/C200/)).getByRole("button", { name: "Edit" }));

    const form = screen.getByRole("form", { name: "Edit 2021 Mercedes-Benz C200 Avantgarde" });
    fireEvent.click(within(form).getByRole("radio", { name: "Recond" }));
    await choose(form, "Imported from", "United Kingdom");
    fireEvent.change(within(form).getByRole("textbox", { name: "Auction grade" }), { target: { value: "4" } });
    fireEvent.click(within(form).getByRole("radio", { name: "Used" }));
    expect(within(form).queryByRole("textbox", { name: "Auction grade" })).toBeNull();
    fireEvent.click(within(form).getByRole("button", { name: "Save changes" }));

    await vi.waitFor(() => expect(backend.callsTo("PATCH /api/admin/showroom/listings/{id}")).toHaveLength(1));
    expect(backend.callsTo("PATCH /api/admin/showroom/listings/{id}")[0]?.body).toMatchObject({
      specs: { condition: "used", importCountry: null, auctionGrade: null },
    });
  });

  it("keeps Save off while a spec number isn't a whole number", async () => {
    renderInApp(<ListingsScreen />);
    fireEvent.click(within(await card(/C200/)).getByRole("button", { name: "Edit" }));
    const form = screen.getByRole("form", { name: "Edit 2021 Mercedes-Benz C200 Avantgarde" });
    const save = within(form).getByRole("button", { name: "Save changes" });
    expect(save.hasAttribute("disabled") || save.getAttribute("aria-disabled") === "true").toBe(false);
    fireEvent.change(within(form).getByRole("textbox", { name: "Engine (cc)" }), { target: { value: "1.5" } });
    expect(save.hasAttribute("disabled") || save.getAttribute("aria-disabled") === "true").toBe(true);
  });

  it("edits a car's price and description from what it holds now", async () => {
    backend.on("PATCH /api/admin/showroom/listings/{id}", () => {
      listings([accordListing(), listingBody({ priceSen: 16500000 })]);
      return { status: 200, body: listingBody({ priceSen: 16500000 }) };
    });
    renderInApp(<ListingsScreen />);
    fireEvent.click(within(await card(/C200/)).getByRole("button", { name: "Edit" }));

    const form = screen.getByRole("form", { name: "Edit 2021 Mercedes-Benz C200 Avantgarde" });
    const price = within(form).getByRole("textbox", { name: "Price (RM)" }) as HTMLInputElement;
    expect(price.value).toBe("168800.00");
    fireEvent.change(price, { target: { value: "165000" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Description (BM, optional)" }), {
      target: { value: "Seorang pemilik." },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText("Saved. The public site shows the change.")).toBeTruthy();
    const [call] = backend.callsTo("PATCH /api/admin/showroom/listings/{id}");
    expect(call?.path).toBe(`/api/admin/showroom/listings/${C200}`);
    expect(call?.body).toMatchObject({
      priceSen: 16500000,
      description: { en: "One owner, full service history.", ms: "Seorang pemilik." },
      vehicle: { make: "Mercedes-Benz", model: "C200 Avantgarde", year: 2021, sizeClass: "M" },
    });
    expect(within(await card(/C200/)).getByText(/^RM\s165,000\.00$/)).toBeTruthy();
  });

  it("moves a car between draft, for sale and reserved, and says when it sold meanwhile", async () => {
    backend.on("POST /api/admin/showroom/listings/{id}/status", (call) =>
      (call.body as { status: string }).status === "reserved"
        ? { status: 200, body: listingBody({ status: "reserved" }) }
        : problemReply("listing-sold", 409),
    );
    renderInApp(<ListingsScreen />);
    const c200 = await card(/C200/);
    expect(
      within(c200)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Edit", "More"]);

    expect(await moreFor(c200)).toEqual(["Reserve", "Take off the site"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Reserve" }));
    expect(await within(c200).findByText("Now Reserved.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/showroom/listings/{id}/status").map((c) => c.body)).toEqual([
      { status: "reserved" },
    ]);
    expect(backend.callsTo("POST /api/admin/showroom/listings/{id}/status")[0]?.path).toBe(
      `/api/admin/showroom/listings/${C200}/status`,
    );

    await moreFor(c200);
    fireEvent.click(screen.getByRole("menuitem", { name: "Take off the site" }));
    expect(await within(c200).findByText("This car is sold, so it can't change any more.")).toBeTruthy();
  });

  it('leaves "Add a car" the only gold button, and keeps the rest in More', async () => {
    listings([civicListing({ status: "reserved" }), listingBody({ status: "draft", published: false })]);
    renderInApp(<ListingsScreen />);
    const civic = await card(/Civic/);
    const gold = [...document.querySelectorAll(".button--primary")].map((b) => b.textContent);
    expect(gold).toEqual(["Add a car"]);
    expect(await moreFor(civic)).toEqual(["Put on sale", "Take off the site"]);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    const draft = await card(/C200/);
    expect(within(draft).getByRole("button", { name: "Put on sale" })).toBeTruthy();
    expect(await moreFor(draft)).toEqual(["Reserve"]);
  });

  it("keeps every status tab, counting 0 where there are no cars", async () => {
    renderInApp(<ListingsScreen />);
    const tabs = await screen.findByRole("radiogroup", { name: "Status" });
    expect(
      within(tabs)
        .getAllByRole("radio")
        .map((r) => r.textContent),
    ).toEqual(["All 2", "Available 1", "Reserved 0", "Draft 0", "Sold 1"]);
    fireEvent.click(within(tabs).getByRole("radio", { name: /^Reserved/ }));
    expect(screen.queryAllByRole("article")).toEqual([]);
  });

  it("has a tab for each status, with Sold last in the list and the tabs", async () => {
    listings([
      accordListing(),
      civicListing({ status: "draft", published: false }),
      listingBody(),
      civicListing({ id: "0193b6c0-0000-7000-8000-000000005009", status: "reserved" }),
    ]);
    renderInApp(<ListingsScreen />);
    const tabs = await screen.findByRole("radiogroup", { name: "Status" });
    expect(
      within(tabs)
        .getAllByRole("radio")
        .map((r) => r.textContent),
    ).toEqual(["All 4", "Available 1", "Reserved 1", "Draft 1", "Sold 1"]);
    const statuses = () =>
      screen.getAllByRole("article").map((a) => within(a).getByText(/^(Available|Reserved|Draft|Sold)$/).textContent);
    expect(statuses()).toEqual(["Available", "Reserved", "Draft", "Sold"]);

    fireEvent.click(within(tabs).getByRole("radio", { name: /^Sold/ }));
    expect(statuses()).toEqual(["Sold"]);
    fireEvent.click(within(tabs).getByRole("radio", { name: /^Draft/ }));
    expect(statuses()).toEqual(["Draft"]);
  });

  it("adds photos to a Listing through the uploads, then shows what the server kept", async () => {
    backend.on("POST /api/admin/uploads", {
      status: 201,
      body: {
        uploadId: "0193b6c0-0000-7000-8000-000000005601",
        url: `${backend.url}/bucket`,
        fields: { key: "quarantine/x", Policy: "p" },
        expiresAt: myt("2026-12-12", "10:05"),
      },
    });
    backend.on("POST /bucket", { status: 204 });
    backend.on("POST /api/admin/uploads/{uploadId}/complete", () => {
      const second = { ...C200_PHOTO, id: NEW_PHOTO, url: `https://bucket.example.test/clean/${NEW_PHOTO}.webp` };
      listings([accordListing(), listingBody({ photos: [C200_PHOTO, second] })]);
      return { status: 201, body: {} };
    });
    renderInApp(<ListingsScreen />);
    const c200 = await card(/C200/);

    fireEvent.click(within(c200).getByRole("button", { name: "Edit" }));
    const file = new File([new Uint8Array(300)], "c200-side.png", { type: "image/png" });
    fireEvent.change(within(c200).getByLabelText("Add photos"), { target: { files: [file] } });
    expect(await within(c200).findByRole("img", { name: "Photo 2 of 2" })).toBeTruthy();
    expect(within(c200).getByRole("list", { name: "Photos" })).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/uploads")[0]?.body).toEqual({
      purpose: "listing",
      ownerId: C200,
      contentType: "image/png",
      bytes: 300,
    });
  });

  it("says when there are no cars yet", async () => {
    listings([]);
    renderInApp(<ListingsScreen />);
    expect(await screen.findByText("No cars listed yet")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add a car" })).toBeTruthy();
  });

  it("shows a skeleton while loading, and a retry with the trace id when loading fails", async () => {
    backend.on("GET /api/admin/showroom/listings", problemReply("internal", 500));
    renderInApp(<ListingsScreen />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText("Trace ID: trace-0000")).toBeTruthy();
    listings([listingBody()]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await card(/C200/)).toBeTruthy();
  });

  it("says when the role can't see Listings", async () => {
    backend.on("GET /api/admin/showroom/listings", problemReply("forbidden", 403));
    renderInApp(<ListingsScreen />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add a car" })).toBeNull();
  });

  it("reads in Chinese too", async () => {
    renderInApp(<ListingsScreen />, "zh-CN");
    expect(await screen.findByRole("heading", { level: 1, name: "在售车辆" })).toBeTruthy();
    const c200 = await card(/C200/);
    expect(within(c200).getByText("在售")).toBeTruthy();
    expect(within(c200).getByRole("link", { name: "出售这辆车" })).toBeTruthy();
  });
});
