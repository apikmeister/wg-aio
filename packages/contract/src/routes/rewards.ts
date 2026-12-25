import { createRoute, z } from "@hono/zod-openapi";
import { COMPANY_CODES, VOUCHER_KINDS, VOUCHER_STATUSES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { adminRefusals, CursorQuery, customerRefusals, IdParams } from "../shared.js";
import { ManagerApprovalBody } from "./auth.js";
import { HeldPoints } from "./club.js";
import { Translated } from "./public.js";

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const noQuery = z.strictObject({});
const points = z.number().int();

export const CompanyRef = z
  .strictObject({ id: z.uuid(), code: z.enum(COMPANY_CODES), name: z.string() })
  .openapi("CompanyRef");

// a value off the bill, or one Service
export const VoucherCovers = z
  .union([
    z.strictObject({ valueSen: z.number().int() }),
    z.strictObject({ service: z.strictObject({ id: z.uuid(), name: Translated }) }),
  ])
  .openapi("VoucherCovers");

export const ClubReward = z
  .strictObject({
    id: z.uuid(),
    // where its Voucher can be used
    company: CompanyRef,
    name: Translated,
    description: Translated,
    pointsCost: points,
    covers: VoucherCovers,
    // how many more spendable Points it needs; 0 when it can be got now, unless in Points Debt
    pointsShort: points,
    // enough spendable Points and no Points Debt
    canGet: z.boolean(),
  })
  .openapi("ClubReward");

export const ClubRewards = z
  .strictObject({
    spendable: points,
    // Points Debt blocks every Reward
    debt: points,
    // on hold or frozen, and why
    held: z.array(HeldPoints),
    // how long a Voucher lasts
    voucherMonths: z.number().int(),
    // shown before redeeming
    notice: Translated,
    // cheapest first
    rewards: z.array(ClubReward),
  })
  .openapi("ClubRewards");

export const ClubVoucher = z
  .strictObject({
    id: z.uuid(),
    kind: z.enum(VOUCHER_KINDS),
    // expired once its time is up, even before the nightly run marks it
    status: z.enum(VOUCHER_STATUSES),
    // the Reward's name; null for the welcome Voucher
    name: Translated.nullable(),
    // where it can be used
    company: CompanyRef,
    covers: VoucherCovers,
    pointsSpent: points,
    expiresAt: z.iso.datetime(),
    // the QR to show at the counter, as SVG, only while it can be used; it holds an opaque token only
    qrSvg: z.string().nullable(),
  })
  .openapi("ClubVoucher");

export const RewardRedeemed = z.strictObject({ voucher: ClubVoucher, spendable: points }).openapi("RewardRedeemed");

export const ClubVouchers = z
  .strictObject({
    // usable ones first, soonest expiry first; then a page of the rest, latest expiry first
    vouchers: z.array(ClubVoucher),
    pastNextCursor: z.string().nullable().openapi({ description: "For older past Vouchers; null when there are none" }),
  })
  .openapi("ClubVouchers");

export const ClubVoucherPage = z
  .strictObject({ vouchers: z.array(ClubVoucher), nextCursor: z.string().nullable() })
  .openapi("ClubVoucherPage");

export const clubRewardsRoute = createRoute({
  method: "get",
  path: "/api/club/rewards",
  summary:
    "The active Rewards of both Companies with their Points cost and what the signed-in Customer still needs, plus the notice that an unused Voucher returns nothing when it expires",
  security: [{ apiKey: [] }],
  request: { query: noQuery },
  responses: { 200: { description: "Rewards", ...json(ClubRewards) }, ...customerRefusals },
});

export const clubRewardRedeemRoute = createRoute({
  method: "post",
  path: "/api/club/rewards/{id}/redeem",
  summary:
    "Get a Reward: one transaction spends its Points from the Lots that expire soonest and gives a single-use Voucher that lasts the Voucher months",
  security: [{ apiKey: [] }],
  request: { params: IdParams, query: noQuery },
  responses: {
    201: { description: "The new Voucher", ...json(RewardRedeemed) },
    ...customerRefusals,
    404: problemResponse("No Customer for this session, or no such active Reward"),
    422: problemResponse("Not enough spendable Points, or Points Debt"),
  },
});

export const VoucherCancelled = z
  .strictObject({
    voucher: z.strictObject({ id: z.uuid(), status: z.literal("cancelled") }),
    // the Points spent on it, back as a new Lot; null for a Voucher that cost none
    returnedLot: z
      .strictObject({
        id: z.uuid(),
        // what the Lot holds once any Points Debt is paid off out of it
        points,
        debtRepaid: points,
        expiresAt: z.iso.datetime(),
        qualifying: z.boolean(),
      })
      .nullable(),
  })
  .openapi("VoucherCancelled");

export const voucherCancelRoute = createRoute({
  method: "post",
  path: "/api/admin/vouchers/{id}/cancel",
  summary:
    "Cancel an unused Voucher with a Manager PIN. Its Points come back as a new Lot that is not Qualifying and expires after the Voucher return days. The approver is a Branch Manager of the actor's Branch or the Owner.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(ManagerApprovalBody) },
  responses: {
    200: { description: "The cancelled Voucher and the returned Lot", ...json(VoucherCancelled) },
    ...adminRefusals("No such Voucher"),
    403: problemResponse(
      "Not the admin site, a role that can't cancel, the actor's own Customer, or the PIN is wrong, locked or not a manager's for this Branch",
    ),
    409: problemResponse("The Voucher is used, expired or already cancelled"),
  },
});

export const clubVouchersRoute = createRoute({
  method: "get",
  path: "/api/club/vouchers",
  summary:
    "The signed-in Customer's Voucher wallet: where each Voucher can be used, what it covers, its expiry and status, and the QR of each one that can still be used",
  security: [{ apiKey: [] }],
  request: { query: noQuery },
  responses: { 200: { description: "Vouchers", ...json(ClubVouchers) }, ...customerRefusals },
});

export const clubPastVouchersRoute = createRoute({
  method: "get",
  path: "/api/club/vouchers/past",
  summary:
    "Older used, expired and cancelled Vouchers of the signed-in Customer, latest expiry first, a page at a time after the ones the wallet came with",
  security: [{ apiKey: [] }],
  request: { query: CursorQuery },
  responses: { 200: { description: "A page of past Vouchers", ...json(ClubVoucherPage) }, ...customerRefusals },
});
