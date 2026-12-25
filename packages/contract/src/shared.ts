import { z } from "@hono/zod-openapi";
import { problemResponse } from "./problem.js";

export const Myt = z.iso.datetime({ offset: true }).openapi({ description: "MYT, written with its +08:00 offset" });

export const IdParams = z.strictObject({ id: z.uuid().openapi({ param: { name: "id", in: "path" } }) });

// what any signed-in Member App route can refuse
export const customerRefusals = {
  400: problemResponse("Invalid input"),
  401: problemResponse("Not signed in"),
  403: problemResponse("Not the club site"),
  404: problemResponse("No Customer for this session"),
};

// what any admin route can refuse, plus its own 404
export const adminRefusals = (notFound: string) => ({
  400: problemResponse("Invalid input"),
  401: problemResponse("Not signed in"),
  403: problemResponse("Not the admin site, outside the actor's Branch or role, or the actor's own Customer"),
  404: problemResponse(notFound),
});

// the next page of a list that came with its first page
export const CursorQuery = z.strictObject({ cursor: z.string().max(200).optional() }).openapi("CursorQuery");
