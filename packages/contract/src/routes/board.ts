import { createRoute, z } from "@hono/zod-openapi";
import { BAY_TYPES } from "../enums.js";
import { problemResponse } from "../problem.js";

// a MYT calendar day
export const BoardQuery = z.strictObject({ branchId: z.uuid(), date: z.iso.date() }).openapi("BoardQuery");

// times are MYT, written with their +08:00 offset
const Myt = z.iso.datetime({ offset: true });

const BoardItemBase = {
  id: z.uuid(),
  start: Myt,
  end: Myt,
  vehicle: z.strictObject({ make: z.string().nullable(), model: z.string().nullable(), plate: z.string().nullable() }),
  customer: z.strictObject({
    // only the first name for a Detailer
    name: z.string(),
    // masked, and null for a Detailer
    phone: z.string().nullable(),
  }),
};

export const BoardItem = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("booking"),
      ...BoardItemBase,
      status: z.enum(["tentative", "confirmed", "no_show"]),
    }),
    z.strictObject({
      kind: z.literal("job"),
      ...BoardItemBase,
      status: z.enum(["checked_in", "in_progress", "qc", "ready", "collected"]),
    }),
  ])
  .openapi("BoardItem");

export const Board = z
  .strictObject({
    date: z.iso.date(),
    now: Myt,
    // null on a closed day
    hours: z.strictObject({ opensAt: z.string(), closesAt: z.string() }).nullable(),
    bays: z.array(
      z.strictObject({ id: z.uuid(), code: z.string(), type: z.enum(BAY_TYPES), items: z.array(BoardItem) }),
    ),
  })
  .openapi("Board");

export const boardRoute = createRoute({
  method: "get",
  path: "/api/admin/board",
  summary: "One Branch's Bays for one day, with the Bookings and Jobs on each. A Detailer sees today only.",
  security: [{ apiKey: [] }],
  request: { query: BoardQuery },
  responses: {
    200: { description: "Board", content: { "application/json": { schema: Board } } },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not this actor's Branch or day"),
    404: problemResponse("No such Branch"),
  },
});
