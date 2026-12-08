import { createRoute, z } from "@hono/zod-openapi";
import { PHOTO_PURPOSES } from "../enums.js";
import { problemResponse } from "../problem.js";

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
export const UPLOAD_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const JOB_PHOTO_PURPOSES = ["job_before", "job_after", "job_progress", "job_problem"] as const;
export const ADMIN_PHOTO_PURPOSES = [...JOB_PHOTO_PURPOSES, "listing"] as const;

export const UploadRequestBody = z
  .strictObject({
    purpose: z.enum(ADMIN_PHOTO_PURPOSES),
    ownerId: z.uuid(),
    contentType: z.enum(UPLOAD_CONTENT_TYPES),
    bytes: z.number().int().min(1).max(MAX_UPLOAD_BYTES),
  })
  .openapi("UploadRequestBody");

export const PresignedUpload = z
  .strictObject({
    uploadId: z.uuid(),
    url: z.url(),
    // post these as they are, with the file last
    fields: z.record(z.string(), z.string()),
    expiresAt: z.iso.datetime(),
  })
  .openapi("PresignedUpload");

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
    201: { description: "Presigned upload", ...json(PresignedUpload) },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not allowed, or no such Job or Listing"),
    409: problemResponse("The record takes no more photos"),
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

// a Customer adds photos only to their own Quotation Requests
export const CLUB_PHOTO_PURPOSES = ["quotation_request"] as const;

export const ClubUploadRequestBody = z
  .strictObject({
    purpose: z.enum(CLUB_PHOTO_PURPOSES),
    ownerId: z.uuid(),
    contentType: z.enum(UPLOAD_CONTENT_TYPES),
    bytes: z.number().int().min(1).max(MAX_UPLOAD_BYTES),
  })
  .openapi("ClubUploadRequestBody");

export const clubCreateUploadRoute = createRoute({
  method: "post",
  path: "/api/club/uploads",
  summary: "Ask to upload a photo to the Customer's own record. Returns a presigned POST, good for 5 minutes.",
  security: [{ apiKey: [] }],
  request: { body: { required: true, ...json(ClubUploadRequestBody) } },
  responses: {
    201: { description: "Presigned upload", ...json(PresignedUpload) },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not allowed, or no such record"),
    409: problemResponse("The Quotation Request is closed"),
  },
});

export const clubCompleteUploadRoute = createRoute({
  method: "post",
  path: "/api/club/uploads/{uploadId}/complete",
  summary: "Check and clean an uploaded photo, then record it",
  security: [{ apiKey: [] }],
  request: { params: z.strictObject({ uploadId: z.uuid() }) },
  responses: {
    201: { description: "Photo recorded", ...json(Photo) },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not allowed"),
    404: problemResponse("No open upload with this id"),
    409: problemResponse("Nothing has been uploaded yet, or the Quotation Request is closed"),
    422: problemResponse("Not an allowed image; the file was deleted"),
  },
});

export const clubPhotoLinkRoute = createRoute({
  method: "get",
  path: "/api/club/photos/{photoId}/link",
  summary: "A link to one of the Customer's own clean photos, good for 5 minutes",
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
