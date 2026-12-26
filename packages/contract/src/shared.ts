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

// Points go in steps of `step`, at least `min` at a time
export const PointsRule = z
  .strictObject({ step: z.number().int(), min: z.number().int(), senPerPoint: z.number().int() })
  .openapi("PointsRule");
