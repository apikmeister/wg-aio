import { z } from "@hono/zod-openapi";

export const Problem = z
  .object({
    type: z.string(),
    title: z.string(),
    status: z.number().int(),
    traceId: z.string(),
    errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
    attemptsLeft: z.number().int().optional(),
    retryAfterSeconds: z.number().int().optional(),
    check: z.string().optional(),
    // with just-taken: the next free starts after the one asked for
    nextStarts: z.array(z.iso.datetime()).optional(),
    // with bay-time-clash: what holds the Bay time now
    clash: z.object({ bookingId: z.uuid().nullable(), jobId: z.uuid().nullable() }).optional(),
    // with a refused check-in QR: whose Booking it is
    refusal: z.enum(["other-branch", "own-customer"]).optional(),
  })
  .openapi("Problem");

export const problemResponse = (description: string) => ({
  description,
  content: { "application/problem+json": { schema: Problem } },
});
