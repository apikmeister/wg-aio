import { createRoute, z } from "@hono/zod-openapi";
import { CAR_SALE_METHODS, ENQUIRY_STATUSES, LISTING_STATUSES, SIZE_CLASSES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { adminRefusals, IdParams } from "../shared.js";
import { Phone } from "./auth.js";
import { Translated } from "./public.js";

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
    description: Translated,
    body: z.string(),
    transmission: z.string(),
    mileageKm: z.number().int(),
    vehicle: z.strictObject({
      id: z.uuid(),
      make: z.string().nullable(),
      model: z.string().nullable(),
      year: z.number().int().nullable(),
      colour: z.string().nullable(),
      sizeClass: z.enum(SIZE_CLASSES),
    }),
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

const showroomRefusals = adminRefusals("No such Listing");

export const adminListingsRoute = createRoute({
  method: "get",
  path: "/api/admin/showroom/listings",
  summary: "Wheelersgate Automotives' Listings, cheapest first, optionally one status only. Sales and the Owner.",
  security: [{ apiKey: [] }],
  request: { query: AdminListingsQuery },
  responses: { 200: ok("Listings", AdminListings), ...showroomRefusals },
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
    // an Automotives Voucher of the buyer's
    voucherId: z.uuid().optional(),
  })
  .openapi("SaleChoice");

export const CarSalePaymentBody = z
  .strictObject({
    method: z.enum(CAR_SALE_METHODS),
    amountSen: z.number().int().min(1).max(1_000_000_000),
    // the bank or financier's reference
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
    // floor(net / RM100), with no Tier multiplier
    pointsToEarn: z.number().int(),
    spendablePoints: z.number().int(),
    // the most the buyer can spend on this car: spendable, stepped and capped
    maxPoints: z.number().int(),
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
    // Pending until then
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
  "The Listing isn't available or reserved; Points not 0 or steps of 20 from 100, over the RM2,000 cap, more than spendable or in Points Debt; a Voucher that isn't an active Automotives Voucher of the buyer's";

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
    "Record a car sale: the Points discount and Voucher are spent, the payments recorded, the car moves to the buyer's Garage, Points are earned with no Tier multiplier (Pending for 14 days, Points Debt repaid first), and the buyer gets the welcome Ceramic Coating Voucher and a WG Club invite.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(SaleBody) },
  responses: {
    201: ok("Sold", CarSaleRecorded),
    ...adminRefusals("No such Listing or Customer"),
    422: problemResponse(`${saleRules}; or payments that don't add up to the net amount`),
  },
});
