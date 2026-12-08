import { createRoute, z } from "@hono/zod-openapi";
import { LANGUAGES, MOVEMENT_CATEGORIES, MOVEMENT_TYPES, TIER_CHANGE_REASONS, TIERS } from "../enums.js";
import { problemResponse } from "../problem.js";

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const noQuery = z.strictObject({});
const points = z.number().int();

export const PointsMovementView = z
  .strictObject({
    id: z.uuid(),
    type: z.enum(MOVEMENT_TYPES),
    category: z.enum(MOVEMENT_CATEGORIES),
    points,
    balanceAfter: points,
    at: z.iso.datetime(),
    company: z.strictObject({ id: z.uuid(), name: z.string() }),
    // in the Customer's message language
    label: z.string(),
  })
  .openapi("PointsMovementView");

export const ClubPoints = z
  .strictObject({
    // below zero is Points Debt
    balance: points,
    // what can be spent right now: nothing while in Points Debt, and never what's on hold
    spendable: points,
    pendingTotal: points,
    // "X Points pending, available <date>", soonest first
    pending: z.array(z.strictObject({ points, availableAt: z.iso.datetime() })),
    onHold: points,
    frozen: points,
    // spendable Points that expire in the next 30 days, still listed through their expiry day, soonest first
    expiringSoon: z.array(z.strictObject({ points, expiresAt: z.iso.datetime() })),
    debt: points,
    language: z.enum(LANGUAGES),
    // newest first, the latest 100
    movements: z.array(PointsMovementView),
  })
  .openapi("ClubPoints");

export const TierBenefits = z
  .strictObject({
    tier: z.enum(TIERS),
    threshold: points,
    discountPct: z.number(),
    multiplier: z.number(),
  })
  .openapi("TierBenefits");

export const ClubTier = z
  .strictObject({
    tier: z.enum(TIERS),
    // earned in the 12 months up to now, less what was taken back
    qualifying: points,
    // an invited Black Tier isn't checked until then
    heldUntil: z.iso.datetime().nullable(),
    next: z.strictObject({ tier: z.enum(TIERS), threshold: points, needed: points }).nullable(),
    tiers: z.array(TierBenefits),
    // the one-time "You're Platinum" moment, until it's marked seen
    moment: z.strictObject({ fromTier: z.enum(TIERS), toTier: z.enum(TIERS), at: z.iso.datetime() }).nullable(),
    history: z.array(
      z.strictObject({
        fromTier: z.enum(TIERS),
        toTier: z.enum(TIERS),
        reason: z.enum(TIER_CHANGE_REASONS),
        at: z.iso.datetime(),
      }),
    ),
  })
  .openapi("ClubTier");

const customerRefusals = {
  400: problemResponse("Invalid input"),
  401: problemResponse("Not signed in"),
  403: problemResponse("Not the club site"),
  404: problemResponse("No Customer for this session"),
};

export const clubPointsRoute = createRoute({
  method: "get",
  path: "/api/club/points",
  summary:
    "The signed-in Customer's Points: balance, Pending with the date each becomes spendable, on hold or frozen, expiring soon, Points Debt and the movement history in their message language",
  security: [{ apiKey: [] }],
  request: { query: noQuery },
  responses: { 200: { description: "Points", ...json(ClubPoints) }, ...customerRefusals },
});

export const clubTierRoute = createRoute({
  method: "get",
  path: "/api/club/tier",
  summary:
    "The signed-in Customer's Tier, Qualifying Points progress, the benefits of every Tier and an upgrade moment not yet seen",
  security: [{ apiKey: [] }],
  request: { query: noQuery },
  responses: { 200: { description: "Tier", ...json(ClubTier) }, ...customerRefusals },
});

export const clubTierSeenRoute = createRoute({
  method: "post",
  path: "/api/club/tier/seen",
  summary: "Mark the signed-in Customer's Tier moment as seen, so it shows once",
  security: [{ apiKey: [] }],
  request: { query: noQuery },
  responses: { 200: { description: "Tier", ...json(ClubTier) }, ...customerRefusals },
});
