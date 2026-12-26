import { createRoute, z } from "@hono/zod-openapi";
import {
  CAR_BODIES,
  CAR_CONDITIONS,
  CAR_FEATURES,
  CAR_SALE_METHODS,
  CAR_SALE_STATUSES,
  DRIVES,
  ENQUIRY_STATUSES,
  FUELS,
  GEARBOXES,
  LISTING_STATUSES,
  SERVICE_HISTORIES,
  SIZE_CLASSES,
} from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { adminRefusals, IdParams, PointsRule } from "../shared.js";
import { Phone } from "./auth.js";
import { CarSpecs, Translated } from "./public.js";
import { RefundRaiseState } from "./refunds.js";

const ok = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});

export const AdminListing = z
  .strictObject({
    id: z.uuid(),
    status: z.enum(LISTING_STATUSES),
    published: z.boolean(),
    priceSen: z.number().int(),
    wasPriceSen: z.number().int().nullable().openapi({ description: "The price before the last cut" }),
    priceCutOn: z.iso.date().nullable(),
    daysListed: z.number().int().nullable().openapi({
      description: "Days on the public site, from the day it was first put up; null for a draft or a sold car",
    }),
    description: Translated,
    body: z.enum(CAR_BODIES),
    transmission: z.enum(GEARBOXES),
    mileageKm: z.number().int(),
    specs: CarSpecs,
    vehicle: z.strictObject({
      id: z.uuid(),
      make: z.string().nullable(),
      model: z.string().nullable(),
      year: z.number().int().nullable(),
      colour: z.string().nullable(),
      sizeClass: z.enum(SIZE_CLASSES),
    }),
    // oldest first, each with a link that lasts 5 minutes
    photos: z.array(z.strictObject({ id: z.uuid(), url: z.url(), expiresAt: z.iso.datetime() })),
  })
  .openapi("AdminListing");

export const AdminListingsQuery = z
  .strictObject({ status: z.enum(LISTING_STATUSES).optional() })
  .openapi("AdminListingsQuery");

export const AdminListings = z.strictObject({ listings: z.array(AdminListing) }).openapi("AdminListings");

// Sold comes only from recording a sale
export const ListingStatusBody = z
  .strictObject({ status: z.enum(["draft", "available", "reserved"]) })
  .openapi("ListingStatusBody");

const text = (max: number) => z.string().trim().min(1).max(max);

export const StockVehicleBody = z
  .strictObject({
    make: text(60),
    model: text(80),
    year: z.number().int().min(1950).max(2100),
    colour: text(40),
    sizeClass: z.enum(SIZE_CLASSES),
  })
  .openapi("StockVehicleBody");

const translatedText = (max: number) =>
  z.strictObject({ en: text(max), ms: text(max).optional(), "zh-CN": text(max).optional() });

const between = (min: number, max: number) => z.number().int().min(min).max(max).nullable();

export const CarSpecsBody = z
  .strictObject({
    variant: text(60).nullable(),
    condition: z.enum(CAR_CONDITIONS),
    registeredYear: between(1950, 2100),
    engineCc: between(50, 10_000),
    powerHp: between(1, 2_000),
    fuel: z.enum(FUELS).nullable(),
    gears: between(1, 12),
    drive: z.enum(DRIVES).nullable(),
    seats: between(1, 60),
    doors: between(1, 6),
    owners: between(0, 20),
    serviceHistory: z.enum(SERVICE_HISTORIES).nullable(),
    warrantyUntil: z.iso.date().nullable(),
    importCountry: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .nullable(),
    auctionGrade: text(10).nullable(),
    features: z
      .array(z.enum(CAR_FEATURES))
      .refine((list) => new Set(list).size === list.length, { message: "A feature twice" }),
    featuresOther: translatedText(300).nullable(),
  })
  .openapi("CarSpecsBody", {
    description: "Import country and auction grade only for a recond car; the server checks that again on every save",
  });

const listingDetails = {
  priceSen: z.number().int().min(100).max(1_000_000_000),
  description: translatedText(2000).openapi("ListingDescription"),
  body: z.enum(CAR_BODIES),
  transmission: z.enum(GEARBOXES),
  mileageKm: z.number().int().min(0).max(2_000_000),
};

export const NewListingBody = z
  .strictObject({
    vehicle: StockVehicleBody,
    ...listingDetails,
    specs: CarSpecsBody.partial().optional().openapi({ description: "Left out, a Used car with nothing else given" }),
    // a draft unless Sales puts it straight up for sale
    status: ListingStatusBody.shape.status.optional(),
  })
  .openapi("NewListingBody");

export const ListingEditBody = z
  .strictObject({
    vehicle: StockVehicleBody.partial().optional(),
    priceSen: listingDetails.priceSen.optional(),
    description: listingDetails.description.optional(),
    body: listingDetails.body.optional(),
    transmission: listingDetails.transmission.optional(),
    mileageKm: listingDetails.mileageKm.optional(),
    specs: CarSpecsBody.partial().optional(),
  })
  .refine((edit) => Object.keys(edit).length > 0, { message: "Nothing to change" })
  .openapi("ListingEditBody");

const showroomRefusals = adminRefusals("No such Listing");
const notRecond = "An import country or auction grade on a car that isn't recond (validation, naming each field)";

export const adminListingsRoute = createRoute({
  method: "get",
  path: "/api/admin/showroom/listings",
  summary: "Wheelersgate Automotives' Listings, cheapest first, optionally one status only. Sales and the Owner.",
  security: [{ apiKey: [] }],
  request: { query: AdminListingsQuery },
  responses: { 200: ok("Listings", AdminListings), ...showroomRefusals },
});

export const listingCreateRoute = createRoute({
  method: "post",
  path: "/api/admin/showroom/listings",
  summary:
    "Add a car to Stock with its Listing, as a draft unless it goes straight up for sale. The public Listings are refreshed.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(NewListingBody) },
  responses: {
    201: ok("The new Listing", AdminListing),
    ...showroomRefusals,
    422: problemResponse(notRecond),
  },
});

export const listingEditRoute = createRoute({
  method: "patch",
  path: "/api/admin/showroom/listings/{id}",
  summary:
    "Change a Listing's price, description or details, or the car's. A Sold Listing can't change. The public Listings are refreshed.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(ListingEditBody) },
  responses: {
    200: ok("The Listing", AdminListing),
    ...showroomRefusals,
    409: problemResponse("The Listing is sold"),
    422: problemResponse(notRecond),
  },
});

export const listingStatusRoute = createRoute({
  method: "post",
  path: "/api/admin/showroom/listings/{id}/status",
  summary:
    "Move a Listing between Draft (off the public site), Available and Reserved. A Sold Listing stays sold. The public Listings are refreshed.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(ListingStatusBody) },
  responses: {
    200: ok("The Listing", AdminListing),
    ...showroomRefusals,
    409: problemResponse("The Listing is sold"),
  },
});

export const AdminEnquiry = z
  .strictObject({
    id: z.uuid(),
    listing: z.strictObject({ id: z.uuid(), title: z.string(), status: z.enum(LISTING_STATUSES) }),
    name: z.string(),
    // in full: Sales calls or WhatsApps them back
    phone: z.string(),
    wantsTestDrive: z.boolean(),
    // the Customer with this phone, if there is one
    customerId: z.uuid().nullable(),
    status: z.enum(ENQUIRY_STATUSES),
    receivedAt: z.iso.datetime(),
  })
  .openapi("AdminEnquiry");

export const AdminEnquiriesQuery = z
  .strictObject({ status: z.enum(ENQUIRY_STATUSES).optional() })
  .openapi("AdminEnquiriesQuery");

export const AdminEnquiries = z.strictObject({ enquiries: z.array(AdminEnquiry) }).openapi("AdminEnquiries");

export const adminEnquiriesRoute = createRoute({
  method: "get",
  path: "/api/admin/showroom/enquiries",
  summary: "Enquiries and test-drive requests, newest first, optionally open or closed only. Sales and the Owner.",
  security: [{ apiKey: [] }],
  request: { query: AdminEnquiriesQuery },
  responses: { 200: ok("Enquiries", AdminEnquiries), ...adminRefusals("Not found") },
});

export const enquiryCloseRoute = createRoute({
  method: "post",
  path: "/api/admin/showroom/enquiries/{id}/close",
  summary: "Close an open Enquiry once Sales has dealt with it",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: ok("The Enquiry", AdminEnquiry),
    ...adminRefusals("No such Enquiry"),
    409: problemResponse("Already closed"),
  },
});

export const enquiryReopenRoute = createRoute({
  method: "post",
  path: "/api/admin/showroom/enquiries/{id}/reopen",
  summary: "Open a closed Enquiry again, e.g. to undo closing it by mistake",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: ok("The Enquiry", AdminEnquiry),
    ...adminRefusals("No such Enquiry"),
    409: problemResponse("Already open"),
  },
});

// what Sales may see of a Customer: no detailing history, Jobs, photos or Points ledger
export const SalesCustomer = z
  .strictObject({
    id: z.uuid(),
    name: z.string(),
    // in full: this is Sales' own buyer
    phone: z.string(),
    // nothing while in Points Debt
    spendablePoints: z.number().int(),
    pointsDebt: z.boolean(),
    // active Vouchers usable at Wheelersgate Automotives, soonest expiry first
    vouchers: z.array(
      z.strictObject({
        id: z.uuid(),
        name: Translated.nullable(),
        valueSen: z.number().int(),
        expiresAt: z.iso.datetime(),
      }),
    ),
    carsBought: z.array(
      z.strictObject({
        carSaleId: z.uuid(),
        listingId: z.uuid(),
        title: z.string(),
        priceSen: z.number().int(),
        soldAt: z.iso.datetime(),
      }),
    ),
  })
  .openapi("SalesCustomer");

export const BuyerLookupBody = z.strictObject({ phone: Phone }).openapi("BuyerLookupBody");

export const BuyerLookup = z
  .discriminatedUnion("status", [
    z.strictObject({ status: z.literal("found"), customer: SalesCustomer }),
    z.strictObject({ status: z.literal("not_found") }),
  ])
  .openapi("BuyerLookup");

export const buyerLookupRoute = createRoute({
  method: "post",
  path: "/api/admin/showroom/buyer-lookup",
  summary: "Find a car buyer by phone, with the limited Customer view Sales may see. Each find is audited.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(BuyerLookupBody) },
  responses: { 200: ok("Found or not", BuyerLookup), ...adminRefusals("Not found") },
});

// no prices or totals from the client: the server prices the car
export const SaleChoice = z
  .strictObject({
    listingId: z.uuid(),
    buyerCustomerId: z.uuid(),
    points: z
      .number()
      .int()
      .min(0)
      .max(10_000_000)
      .openapi({ description: "0, or steps of 20 from 100, up to the car discount cap" }),
    voucherId: z.uuid().optional(),
  })
  .openapi("SaleChoice");

export const CarSalePaymentBody = z
  .strictObject({
    method: z.enum(CAR_SALE_METHODS),
    amountSen: z.number().int().min(1).max(1_000_000_000),
    reference: z.string().trim().min(1).max(100),
  })
  .openapi("CarSalePaymentBody");

export const SaleBody = SaleChoice.extend({
  // together they must come to exactly the net amount
  payments: z.array(CarSalePaymentBody).min(1).max(5),
}).openapi("SaleBody");

const SaleVoucher = z.strictObject({ id: z.uuid(), valueSen: z.number().int() }).nullable();

export const SalePreview = z
  .strictObject({
    listingId: z.uuid(),
    buyerCustomerId: z.uuid(),
    priceSen: z.number().int(),
    points: z.number().int(),
    pointsValueSen: z.number().int(),
    voucher: SaleVoucher,
    // price - Points discount - Voucher, what the payments must add up to
    netSen: z.number().int(),
    // from the net amount at the car earn rate, with no Tier multiplier
    pointsToEarn: z.number().int(),
    spendablePoints: z.number().int(),
    // the most the buyer can spend on this car: spendable, stepped and capped
    maxPoints: z.number().int(),
    pointsRule: PointsRule,
  })
  .openapi("SalePreview");

export const CarSaleRecorded = z
  .strictObject({
    id: z.uuid(),
    listingId: z.uuid(),
    buyerCustomerId: z.uuid(),
    priceSen: z.number().int(),
    points: z.number().int(),
    pointsValueSen: z.number().int(),
    voucher: SaleVoucher,
    netSen: z.number().int(),
    pointsEarned: z.number().int(),
    pointsAvailableAt: z.iso.datetime(),
    soldAt: z.iso.datetime(),
    payments: z.array(
      z.strictObject({
        id: z.uuid(),
        method: z.enum(CAR_SALE_METHODS),
        amountSen: z.number().int(),
        reference: z.string(),
      }),
    ),
    // the Ceramic Coating Voucher every buyer gets, for WG Detailing
    welcomeVoucher: z.strictObject({ id: z.uuid(), expiresAt: z.iso.datetime() }),
  })
  .openapi("CarSaleRecorded");

const saleRules =
  "The Listing isn't available or reserved; Points not 0 or steps of 20 from 100, over the car discount cap, more than spendable or in Points Debt; a Voucher that isn't an active Automotives Voucher of the buyer's";

export const salePreviewRoute = createRoute({
  method: "post",
  path: "/api/admin/showroom/sales/preview",
  summary:
    "Price a car sale for a buyer before recording it: the Points discount, the Voucher, the net amount and the Points the buyer will earn. Changes nothing.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(SaleChoice) },
  responses: {
    200: ok("The sale, priced", SalePreview),
    ...adminRefusals("No such Listing or Customer"),
    422: problemResponse(saleRules),
  },
});

export const saleRecordRoute = createRoute({
  method: "post",
  path: "/api/admin/showroom/sales",
  summary:
    "Record a car sale: the Points discount and Voucher are spent, the payments recorded, the car moves to the buyer's Garage, Points are earned with no Tier multiplier (Pending at first, repaying any Points Debt first), and the buyer gets the welcome Ceramic Coating Voucher and a WG Club invite.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(SaleBody) },
  responses: {
    201: ok("Sold", CarSaleRecorded),
    ...adminRefusals("No such Listing or Customer"),
    422: problemResponse(`${saleRules}; or payments that don't add up to the net amount`),
  },
});

export const MySale = z
  .strictObject({
    id: z.uuid(),
    soldAt: z.iso.datetime(),
    car: z.strictObject({ listingId: z.uuid(), title: z.string() }),
    // in full, to open the limited buyer view
    buyer: z.strictObject({ id: z.uuid(), name: z.string(), phone: z.string() }),
    netSen: z.number().int(),
    // the Points the buyer earned on the car
    pointsGiven: z.number().int(),
    status: z.enum(CAR_SALE_STATUSES),
    soldBy: z.strictObject({ id: z.uuid(), name: z.string() }),
    refund: RefundRaiseState.nullable().openapi({
      description: "Refunding the sale; null when the actor can't raise one",
    }),
  })
  .openapi("MySale");

export const MySales = z.strictObject({ sales: z.array(MySale) }).openapi("MySales");

export const mySalesRoute = createRoute({
  method: "get",
  path: "/api/admin/showroom/my-sales",
  summary: "The signed-in Sales person's own car sales, newest first. The Owner sees everyone's.",
  security: [{ apiKey: [] }],
  responses: { 200: ok("Car sales", MySales), ...adminRefusals("Not found") },
});
