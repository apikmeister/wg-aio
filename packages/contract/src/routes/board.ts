import { createRoute, z } from "@hono/zod-openapi";
import { AGREED_WORK_STATUSES, BAY_TYPES, BOOKING_STATUSES, JOB_STEPS } from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { adminRefusals, IdParams, Myt } from "../shared.js";
import { LocalText } from "./club.js";

export const BoardQuery = z
  .strictObject({ branchId: z.uuid(), date: z.iso.date().openapi({ description: "A MYT calendar day" }) })
  .openapi("BoardQuery");

export const BoardBookingStatus = z.enum(BOOKING_STATUSES).extract(["tentative", "confirmed", "no_show"]);
export const BoardJobStep = z.enum(JOB_STEPS).exclude(["cancelled"]);

const BoardItemBase = {
  id: z.uuid(),
  start: Myt,
  end: Myt,
  vehicle: z.strictObject({ make: z.string().nullable(), model: z.string().nullable(), plate: z.string().nullable() }),
  customer: z.strictObject({
    id: z.uuid().nullable().openapi({ description: "For opening the Customer's page; null for a Detailer" }),
    name: z.string().openapi({ description: "Only the first name for a Detailer" }),
    phone: z.string().nullable().openapi({ description: "Masked, and null for a Detailer" }),
  }),
  clash: z.boolean().openapi({
    description: "An overrun couldn't move the Booking to another Bay: flagged red on the Booking and the Job",
  }),
  services: z.array(LocalText).openapi({
    description: "What the car is in for: the Job's latest Agreed Work, else the Booking's lines",
  }),
  totalSen: z.number().int().nullable().openapi({
    description: "Those lines' list prices added up, before any Tier discount; null for a Detailer",
  }),
};

export const BoardItem = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("booking"),
      ...BoardItemBase,
      status: BoardBookingStatus,
      suggestedMove: z
        .strictObject({ bayId: z.uuid(), start: Myt })
        .nullable()
        .openapi({ description: "On a clash, a suitable Bay free for the Booking's whole time, for a one-click move" }),
      bayType: z.enum(BAY_TYPES).openapi({ description: "The lightest Bay type its work fits" }),
      canCheckIn: z.boolean().openapi({
        description: "Confirmed, due today on the Demo Clock, and the viewer may check in at this Branch",
      }),
    }),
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
      detailer: z.strictObject({ id: z.uuid(), name: z.string() }).nullable(),
      openProblem: z.boolean().openapi({ description: "A Problem was reported that nobody has marked as handled" }),
    }),
  ])
  .openapi("BoardItem");

export const WalkInQueueEntry = z
  .strictObject({
    id: z.uuid(),
    position: z.number().int(),
    vehicle: BoardItemBase.vehicle,
    customer: BoardItemBase.customer,
    bayType: z.enum(BAY_TYPES).openapi({ description: "The lightest Bay type the work fits" }),
    durationMin: z.number().int(),
    estimatedStart: Myt.nullable(),
  })
  .openapi("WalkInQueueEntry");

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
    queue: z.array(WalkInQueueEntry).openapi({ description: "The Walk-in Queue in order, on today's board only" }),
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

export const BookingMoveBody = z
  .strictObject({ bayId: z.uuid(), start: Myt.openapi({ description: "On the 30-minute grid" }) })
  .openapi("BookingMoveBody");

export const BookingBayTime = z
  .strictObject({ id: z.uuid(), bayId: z.uuid(), bayCode: z.string(), start: Myt, end: Myt })
  .openapi("BookingBayTime");

const bookingRefusals = adminRefusals("No such Booking");

export const bookingMoveRoute = createRoute({
  method: "patch",
  path: "/api/admin/bookings/{id}/bay-time",
  summary: "Move a Booking on the board to another Bay or start. A clash on it is cleared.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(BookingMoveBody) },
  responses: {
    200: { description: "Where the Booking is now", content: { "application/json": { schema: BookingBayTime } } },
    ...bookingRefusals,
    409: problemResponse(
      "The Booking can't be moved any more, or someone just took that Bay time (just-taken, with the next free starts)",
    ),
    422: problemResponse("The Bay doesn't suit the work, or the start isn't one the Branch offers"),
  },
});

export const undoNoShowRoute = createRoute({
  method: "post",
  path: "/api/admin/bookings/{id}/undo-no-show",
  summary: "Put a no-show back on the board, only while its Bay time is still free",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: { description: "The Booking's Bay time", content: { "application/json": { schema: BookingBayTime } } },
    ...bookingRefusals,
    409: problemResponse("Not a no-show, or its Bay time has been taken"),
  },
});
