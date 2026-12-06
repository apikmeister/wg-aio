import { createRoute, z } from "@hono/zod-openapi";
import { AGREED_WORK_STATUSES, BAY_TYPES, BOOKING_STATUSES, JOB_STEPS } from "../enums.js";
import { problemResponse } from "../problem.js";

export const BoardQuery = z
  .strictObject({ branchId: z.uuid(), date: z.iso.date().openapi({ description: "A MYT calendar day" }) })
  .openapi("BoardQuery");

const Myt = z.iso.datetime({ offset: true }).openapi({ description: "MYT, written with its +08:00 offset" });

export const BoardBookingStatus = z.enum(BOOKING_STATUSES).extract(["tentative", "confirmed", "no_show"]);
export const BoardJobStep = z.enum(JOB_STEPS).exclude(["cancelled"]);

const BoardItemBase = {
  id: z.uuid(),
  start: Myt,
  end: Myt,
  vehicle: z.strictObject({ make: z.string().nullable(), model: z.string().nullable(), plate: z.string().nullable() }),
  customer: z.strictObject({
    name: z.string().openapi({ description: "Only the first name for a Detailer" }),
    phone: z.string().nullable().openapi({ description: "Masked, and null for a Detailer" }),
  }),
};

export const BoardItem = z
  .discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("booking"), ...BoardItemBase, status: BoardBookingStatus }),
    z.strictObject({
      kind: z.literal("job"),
      ...BoardItemBase,
      status: BoardJobStep,
      booking: z
        .strictObject({ id: z.uuid(), end: Myt })
        .nullable()
        .openapi({ description: "The Booking the Job came from and where it was booked to end; null for a Walk-in" }),
      agreedWork: z
        .enum(AGREED_WORK_STATUSES)
        .exclude(["superseded"])
        .nullable()
        .openapi({ description: "The latest Agreed Work version's status; null before there is one" }),
    }),
  ])
  .openapi("BoardItem");

export const Board = z
  .strictObject({
    view: z
      .enum(["full", "limited"])
      .openapi({ description: "Limited for a Detailer: first names only and no phones" }),
    pickDay: z.boolean().openapi({ description: "False when the actor sees today only, as a Detailer does" }),
    date: z.iso.date(),
    now: Myt,
    hours: z
      .strictObject({ opensAt: z.string(), closesAt: z.string() })
      .nullable()
      .openapi({ description: "Null on a closed day" }),
    bays: z.array(
      z.strictObject({
        id: z.uuid(),
        code: z.string(),
        type: z.enum(BAY_TYPES),
        active: z.boolean().openapi({ description: "An inactive Bay is listed only on a day it has work" }),
        items: z.array(BoardItem),
      }),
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
