import { createRoute, z } from "@hono/zod-openapi";
import { LANGUAGES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { customerRefusals, IdParams, Myt } from "../shared.js";

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });

export const NOTIFICATION_TARGETS = ["booking", "job", "voucher", "vehicle", "points", "tier"] as const;

export const ClubNotification = z
  .strictObject({
    id: z.uuid(),
    event: z.string().openapi({ example: "job.ready" }),
    text: z.string().openapi({ description: "Written by the server in the Customer's message language" }),
    target: z
      .strictObject({ type: z.enum(NOTIFICATION_TARGETS), id: z.uuid().nullable() })
      .nullable()
      .openapi({ description: "What the message is about, for a link to it" }),
    createdAt: Myt,
    readAt: Myt.nullable(),
  })
  .openapi("ClubNotification");

export const NotificationQuery = z
  .strictObject({
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().openapi({ description: "Defaults to 20" }),
  })
  .openapi("NotificationQuery");

export const NotificationPage = z
  .strictObject({
    notifications: z.array(ClubNotification).openapi({ description: "Newest first" }),
    unread: z.number().int().openapi({ description: "Every unread one, not just this page's: the bell's count" }),
    language: z.enum(LANGUAGES),
    nextCursor: z.string().nullable(),
  })
  .openapi("NotificationPage");

export const clubNotificationsRoute = createRoute({
  method: "get",
  path: "/api/club/notifications",
  summary: "The signed-in Customer's bell, a page at a time, with the unread count",
  security: [{ apiKey: [] }],
  request: { query: NotificationQuery },
  responses: { 200: { description: "A page of the bell", ...json(NotificationPage) }, ...customerRefusals },
});

export const clubNotificationReadRoute = createRoute({
  method: "post",
  path: "/api/club/notifications/{id}/read",
  summary: "Mark one of the signed-in Customer's notifications as read. Reading it again changes nothing.",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    204: { description: "Read" },
    ...customerRefusals,
    404: problemResponse("Not one of this Customer's notifications"),
  },
});

export const clubNotificationsReadAllRoute = createRoute({
  method: "post",
  path: "/api/club/notifications/read-all",
  summary: "Mark every one of the signed-in Customer's notifications as read",
  security: [{ apiKey: [] }],
  request: { query: z.strictObject({}) },
  responses: { 204: { description: "All read" }, ...customerRefusals },
});
