import { createRoute, z } from "@hono/zod-openapi";
import { PHOTO_PURPOSES } from "../enums.js";
import { problemResponse } from "../problem.js";

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
export const UPLOAD_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic"] as const;
// Quotation Request and Listing photos come later
export const JOB_PHOTO_PURPOSES = ["job_before", "job_after", "job_progress", "job_problem"] as const;

export const UploadRequestBody = z
  .strictObject({
    purpose: z.enum(JOB_PHOTO_PURPOSES),
    // the Job the photo belongs to
    targetId: z.uuid(),
    contentType: z.enum(UPLOAD_CONTENT_TYPES),
    bytes: z.number().int().min(1).max(MAX_UPLOAD_BYTES),
  })
  .openapi("UploadRequestBody");

export const UploadTicket = z
  .strictObject({
    uploadId: z.uuid(),
    url: z.url(),
    // post these as they are, with the file last
    fields: z.record(z.string(), z.string()),
    expiresAt: z.iso.datetime(),
  })
  .openapi("UploadTicket");

export const Photo = z
  .strictObject({
    id: z.uuid(),
    purpose: z.enum(PHOTO_PURPOSES),
    ownerId: z.uuid(),
    width: z.number().int(),
    height: z.number().int(),
  })
  .openapi("Photo");

export const PhotoLink = z.strictObject({ url: z.url(), expiresAt: z.iso.datetime() }).openapi("PhotoLink");

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });

export const createUploadRoute = createRoute({
  method: "post",
  path: "/api/admin/uploads",
  summary: "Ask to upload a photo. Returns a presigned POST to the quarantine folder, good for 5 minutes.",
  security: [{ apiKey: [] }],
  request: { body: { required: true, ...json(UploadRequestBody) } },
  responses: {
    201: { description: "Upload ticket", ...json(UploadTicket) },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not allowed"),
    404: problemResponse("No such target"),
  },
});

export const completeUploadRoute = createRoute({
  method: "post",
  path: "/api/admin/uploads/{uploadId}/complete",
  summary: "Check and clean an uploaded photo, then record it",
  security: [{ apiKey: [] }],
  request: { params: z.strictObject({ uploadId: z.uuid() }) },
  responses: {
    201: { description: "Photo recorded", ...json(Photo) },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not allowed"),
    404: problemResponse("No open upload with this id"),
    409: problemResponse("Nothing has been uploaded yet"),
    422: problemResponse("Not an allowed image; the file was deleted"),
  },
});

export const photoLinkRoute = createRoute({
  method: "get",
  path: "/api/admin/photos/{photoId}/link",
  summary: "A link to a clean photo, good for 5 minutes",
  security: [{ apiKey: [] }],
  request: { params: z.strictObject({ photoId: z.uuid() }) },
  responses: {
    200: { description: "Link", ...json(PhotoLink) },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not allowed"),
    404: problemResponse("No such photo"),
  },
});
