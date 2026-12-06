import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";
import { v7 } from "uuid";
import { completeUploadRoute, createUploadRoute, photoLinkRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import type { Permission } from "../auth/permissions.js";
import type { Auth } from "../auth/sessions.js";
import type { Db } from "../db/client.js";
import { job, jobEvent, photo, upload } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { MINUTE } from "../time.js";
import { cleanImage } from "./images.js";
import { cleanKey, quarantineKey } from "./storage.js";

const UPLOAD_EXPIRY_MS = 5 * MINUTE;
const LINK_EXPIRY_MS = 5 * MINUTE;

type Purpose = (typeof photo.$inferSelect)["purpose"];
type Action = "add" | "view";

const PHOTO_PERMISSIONS: Partial<Record<Purpose, Record<Action, Permission>>> = {
  job_before: { add: "job.addPhoto", view: "job.view" },
  job_after: { add: "job.addPhoto", view: "job.view" },
  job_progress: { add: "job.addPhoto", view: "job.view" },
  job_problem: { add: "job.reportProblem", view: "job.view" },
};

const issued = (uploadId: string) => and(eq(upload.id, uploadId), eq(upload.status, "issued"));

// a Job that isn't there is refused just like someone else's
async function mayActOnPhoto(db: Db, auth: Auth, purpose: Purpose, ownerId: string, action: Action) {
  const permission = PHOTO_PERMISSIONS[purpose]?.[action];
  if (!auth.actor || !permission) return false;
  const [owner] = await db
    .select({ branchId: job.branchId, customerId: job.customerId, assignedDetailerId: job.assignedDetailerId })
    .from(job)
    .where(eq(job.id, ownerId));
  if (!owner) return false;
  const { branchId, customerId, assignedDetailerId } = owner;
  return can(auth.actor, permission, { branchId, customerId, ...(assignedDetailerId ? { assignedDetailerId } : {}) })
    .ok;
}

export function uploadRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, storage } = deps;
  const fromNow = (ms: number) => new Date(clock.realNow().getTime() + ms);

  // best effort, so the error that got us here is still the one reported
  const discard = (uploadId: string, keys: string[]) =>
    Promise.allSettled([
      ...keys.map((key) => storage.remove(key)),
      db.update(upload).set({ status: "rejected" }).where(issued(uploadId)),
    ]);

  app.openapi(createUploadRoute, async (c) => {
    const auth = c.get("auth");
    const { purpose, ownerId, contentType, bytes } = c.req.valid("json");
    if (!(await mayActOnPhoto(db, auth, purpose, ownerId, "add"))) return problem(c, 403, "forbidden");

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
  });

  app.openapi(completeUploadRoute, async (c) => {
    const auth = c.get("auth");
    const { uploadId } = c.req.valid("param");
    const key = quarantineKey(uploadId);
    const photoId = v7();
    const objectKey = cleanKey(photoId);
    let cleaning = false;

    try {
      return await db.transaction(async (tx) => {
        // skipping a locked row means a parallel complete already has it
        const [pending] = await tx.select().from(upload).where(issued(uploadId)).for("update", { skipLocked: true });
        if (!pending) return problem(c, 404, "not-found");
        if (!(await mayActOnPhoto(db, auth, pending.purpose, pending.ownerId, "add"))) {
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
        await tx.insert(jobEvent).values({
          jobId: pending.ownerId,
          kind: "photo",
          byLoginId: auth.login.id,
          at: await clock.now(),
          data: { photoId, purpose: pending.purpose },
        });
        await tx.update(upload).set({ status: "clean" }).where(eq(upload.id, uploadId));
        await storage.remove(key);
        const { id, purpose, ownerId, width, height } = saved!;
        return c.json({ id, purpose, ownerId, width, height }, 201);
      });
    } catch (err) {
      if (cleaning) await discard(uploadId, [key, objectKey]);
      throw err;
    }
  });

  app.openapi(photoLinkRoute, async (c) => {
    const auth = c.get("auth");
    const { photoId } = c.req.valid("param");
    const [stored] = await db.select().from(photo).where(eq(photo.id, photoId));
    if (!stored) return problem(c, 404, "not-found");
    if (!(await mayActOnPhoto(db, auth, stored.purpose, stored.ownerId, "view"))) return problem(c, 403, "forbidden");

    const expiresAt = fromNow(LINK_EXPIRY_MS);
    const url = await storage.presignGet(stored.objectKey, LINK_EXPIRY_MS / 1000);
    return c.json({ url, expiresAt: expiresAt.toISOString() }, 200);
  });
}
