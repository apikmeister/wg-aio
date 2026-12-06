import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, eq } from "drizzle-orm";
import { v7 } from "uuid";
import {
  clubCompleteUploadRoute,
  clubCreateUploadRoute,
  clubPhotoLinkRoute,
  completeUploadRoute,
  createUploadRoute,
  photoLinkRoute,
} from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import type { Login as Actor, Permission, Target } from "../auth/permissions.js";
import type { Db } from "../db/client.js";
import { job, jobEvent, photo, quotationRequest, upload } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { MINUTE } from "../time.js";
import { cleanImage } from "./images.js";
import { cleanKey, quarantineKey } from "./storage.js";

const UPLOAD_EXPIRY_MS = 5 * MINUTE;
const LINK_EXPIRY_MS = 5 * MINUTE;

type Purpose = (typeof photo.$inferSelect)["purpose"];
type Action = "add" | "view";
type Ctx = Context<AppEnv>;
type UploadAsk = { purpose: Purpose; ownerId: string; contentType: string; bytes: number };

// any one of the listed permissions will do, so a Customer and staff can share a photo
const PHOTO_PERMISSIONS: Partial<Record<Purpose, Record<Action, Permission[]>>> = {
  job_before: { add: ["job.addPhoto"], view: ["job.view"] },
  job_after: { add: ["job.addPhoto"], view: ["job.view"] },
  job_progress: { add: ["job.addPhoto"], view: ["job.view"] },
  job_problem: { add: ["job.reportProblem"], view: ["job.view"] },
  quotation_request: { add: ["quotation.request"], view: ["quotation.request", "quotation.manage"] },
};

const issued = (uploadId: string) => and(eq(upload.id, uploadId), eq(upload.status, "issued"));

async function photoOwner(db: Db, purpose: Purpose, ownerId: string): Promise<Target | undefined> {
  if (purpose === "quotation_request") {
    const [request] = await db
      .select({ branchId: quotationRequest.branchId, customerId: quotationRequest.customerId })
      .from(quotationRequest)
      .where(eq(quotationRequest.id, ownerId));
    return request;
  }
  const [owner] = await db
    .select({ branchId: job.branchId, customerId: job.customerId, assignedDetailerId: job.assignedDetailerId })
    .from(job)
    .where(eq(job.id, ownerId));
  if (!owner) return undefined;
  const { branchId, customerId, assignedDetailerId } = owner;
  return { branchId, customerId, ...(assignedDetailerId ? { assignedDetailerId } : {}) };
}

// a record that isn't there is refused just like someone else's
async function mayActOnPhoto(db: Db, actor: Actor | null, purpose: Purpose, ownerId: string, action: Action) {
  const permissions = PHOTO_PERMISSIONS[purpose]?.[action];
  if (!actor || !permissions) return false;
  const target = await photoOwner(db, purpose, ownerId);
  return !!target && permissions.some((permission) => can(actor, permission, target).ok);
}

function uploadHandlers(deps: Deps) {
  const { db, clock, storage } = deps;
  const fromNow = (ms: number) => new Date(clock.realNow().getTime() + ms);

  // best effort, so the error that got us here is still the one reported
  const discard = (uploadId: string, keys: string[]) =>
    Promise.allSettled([
      ...keys.map((key) => storage.remove(key)),
      db.update(upload).set({ status: "rejected" }).where(issued(uploadId)),
    ]);

  async function askUpload(c: Ctx, actor: Actor | null, { purpose, ownerId, contentType, bytes }: UploadAsk) {
    const auth = c.get("auth");
    if (!(await mayActOnPhoto(db, actor, purpose, ownerId, "add"))) return problem(c, 403, "forbidden");

    const expiresAt = fromNow(UPLOAD_EXPIRY_MS);
    const [row] = await db
      .insert(upload)
      .values({ purpose, ownerId, maxBytes: bytes, status: "issued", expiresAt })
      .returning({ id: upload.id });
    const presigned = await storage.presignPost(quarantineKey(row!.id), {
      contentType,
      maxBytes: bytes,
      // ties the object to this Login, so nobody else can complete it
      metadata: { uploader: auth.login.id },
      expiresIn: UPLOAD_EXPIRY_MS / 1000,
    });
    return c.json({ uploadId: row!.id, ...presigned, expiresAt: expiresAt.toISOString() }, 201);
  }

  async function completeUpload(c: Ctx, actor: Actor | null, uploadId: string) {
    const auth = c.get("auth");
    const key = quarantineKey(uploadId);
    const photoId = v7();
    const objectKey = cleanKey(photoId);
    let cleaning = false;

    try {
      return await db.transaction(async (tx) => {
        // skipping a locked row means a parallel complete already has it
        const [pending] = await tx.select().from(upload).where(issued(uploadId)).for("update", { skipLocked: true });
        if (!pending) return problem(c, 404, "not-found");
        if (!(await mayActOnPhoto(db, actor, pending.purpose, pending.ownerId, "add"))) {
          return problem(c, 403, "forbidden");
        }
        const object = await storage.head(key);
        if (!object) return problem(c, 409, "upload-missing");
        if (object.metadata.uploader !== auth.login.id) return problem(c, 403, "forbidden");

        cleaning = true;
        // the policy already caps it; this is in case the bucket didn't
        const clean = object.size <= pending.maxBytes ? await cleanImage(await storage.read(key)) : undefined;
        if (!clean) {
          await storage.remove(key);
          await tx.update(upload).set({ status: "rejected" }).where(eq(upload.id, uploadId));
          return problem(c, 422, "upload-rejected");
        }

        await storage.write(objectKey, clean.data, "image/webp");
        const [saved] = await tx
          .insert(photo)
          .values({
            id: photoId,
            purpose: pending.purpose,
            ownerId: pending.ownerId,
            objectKey,
            width: clean.width,
            height: clean.height,
            uploadedByLoginId: auth.login.id,
          })
          .returning();
        if (pending.purpose.startsWith("job_")) {
          await tx.insert(jobEvent).values({
            jobId: pending.ownerId,
            kind: "photo",
            byLoginId: auth.login.id,
            at: await clock.now(),
            data: { photoId, purpose: pending.purpose },
          });
        }
        await tx.update(upload).set({ status: "clean" }).where(eq(upload.id, uploadId));
        await storage.remove(key);
        const { id, purpose, ownerId, width, height } = saved!;
        return c.json({ id, purpose, ownerId, width, height }, 201);
      });
    } catch (err) {
      if (cleaning) await discard(uploadId, [key, objectKey]);
      throw err;
    }
  }

  async function photoLink(c: Ctx, actor: Actor | null, photoId: string) {
    const [stored] = await db.select().from(photo).where(eq(photo.id, photoId));
    if (!stored) return problem(c, 404, "not-found");
    if (!(await mayActOnPhoto(db, actor, stored.purpose, stored.ownerId, "view"))) return problem(c, 403, "forbidden");

    const expiresAt = fromNow(LINK_EXPIRY_MS);
    const url = await storage.presignGet(stored.objectKey, LINK_EXPIRY_MS / 1000);
    return c.json({ url, expiresAt: expiresAt.toISOString() }, 200);
  }

  return { askUpload, completeUpload, photoLink };
}

export function uploadRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { askUpload, completeUpload, photoLink } = uploadHandlers(deps);
  const staff = (c: Ctx) => c.get("auth").actor;
  app.openapi(createUploadRoute, (c) => askUpload(c, staff(c), c.req.valid("json")));
  app.openapi(completeUploadRoute, (c) => completeUpload(c, staff(c), c.req.valid("param").uploadId));
  app.openapi(photoLinkRoute, (c) => photoLink(c, staff(c), c.req.valid("param").photoId));
}

// registered after the member check, which sets who the Customer is
export function clubUploadRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { askUpload, completeUpload, photoLink } = uploadHandlers(deps);
  const member = (c: Ctx) => c.get("member");
  app.openapi(clubCreateUploadRoute, (c) => askUpload(c, member(c), c.req.valid("json")));
  app.openapi(clubCompleteUploadRoute, (c) => completeUpload(c, member(c), c.req.valid("param").uploadId));
  app.openapi(clubPhotoLinkRoute, (c) => photoLink(c, member(c), c.req.valid("param").photoId));
}
