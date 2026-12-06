import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq } from "drizzle-orm";
import { v7 } from "uuid";
import { completeUploadRoute, createUploadRoute, photoLinkRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import type { Permission, Target } from "../auth/permissions.js";
import type { Auth } from "../auth/sessions.js";
import type { Db } from "../db/client.js";
import { job, jobEvent, photo, upload } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { MINUTE } from "../time.js";
import { cleanImage } from "./images.js";

export const QUARANTINE = "quarantine/";
const TICKET_MS = 5 * MINUTE;
const LINK_MS = 5 * MINUTE;

type Purpose = (typeof photo.$inferSelect)["purpose"];
type Action = "add" | "view";

const quarantineKey = (uploadId: string) => `${QUARANTINE}${uploadId}`;

// what a photo hangs off, and which permission covers it
async function targetFor(db: Db, purpose: Purpose, ownerId: string, action: Action) {
  if (!purpose.startsWith("job_")) return undefined;
  const [row] = await db
    .select({ branchId: job.branchId, customerId: job.customerId, assignedDetailerId: job.assignedDetailerId })
    .from(job)
    .where(eq(job.id, ownerId));
  if (!row) return undefined;
  const target: Target = { branchId: row.branchId, customerId: row.customerId };
  if (row.assignedDetailerId) target.assignedDetailerId = row.assignedDetailerId;
  const permission: Permission =
    action === "view" ? "job.view" : purpose === "job_problem" ? "job.reportProblem" : "job.addPhoto";
  return { target, permission };
}

const allowed = (auth: Auth, found: { target: Target; permission: Permission }) =>
  !!auth.actor && can(auth.actor, found.permission, found.target).ok;

export function uploadRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, storage } = deps;

  app.openapi(createUploadRoute, async (c) => {
    const auth = c.get("auth");
    const { purpose, targetId, contentType, bytes } = c.req.valid("json");
    const found = await targetFor(db, purpose, targetId, "add");
    if (!found) return problem(c, 404, "not-found");
    if (!allowed(auth, found)) return problem(c, 403, "forbidden");

    const expiresAt = new Date(clock.realNow().getTime() + TICKET_MS);
    const [row] = await db
      .insert(upload)
      .values({ purpose, ownerId: targetId, maxBytes: bytes, status: "issued", expiresAt })
      .returning({ id: upload.id });
    const ticket = await storage.presignPost(quarantineKey(row!.id), {
      contentType,
      maxBytes: bytes,
      // ties the object to this Login, so nobody else can complete it
      metadata: { uploader: auth.login.id },
      expiresIn: TICKET_MS / 1000,
    });
    return c.json({ uploadId: row!.id, ...ticket, expiresAt: expiresAt.toISOString() }, 201);
  });

  app.openapi(completeUploadRoute, async (c) => {
    const auth = c.get("auth");
    const { uploadId } = c.req.valid("param");
    const [row] = await db
      .select()
      .from(upload)
      .where(and(eq(upload.id, uploadId), eq(upload.status, "issued")));
    if (!row) return problem(c, 404, "not-found");
    const found = await targetFor(db, row.purpose, row.ownerId, "add");
    if (!found || !allowed(auth, found)) return problem(c, 403, "forbidden");

    const key = quarantineKey(row.id);
    const object = await storage.head(key);
    if (!object) return problem(c, 409, "upload-missing");
    if (object.metadata.uploader !== auth.login.id) return problem(c, 403, "forbidden");

    const reject = async () => {
      await storage.remove(key);
      await db
        .update(upload)
        .set({ status: "rejected" })
        .where(and(eq(upload.id, row.id), eq(upload.status, "issued")));
      return problem(c, 422, "upload-rejected");
    };
    // the policy already caps it; this is in case the bucket didn't
    if (object.size > row.maxBytes) return reject();
    const clean = await cleanImage(await storage.read(key));
    if (!clean) return reject();

    const photoId = v7();
    const objectKey = `clean/${photoId}.webp`;
    await storage.write(objectKey, clean.data, "image/webp");
    const at = await clock.now();
    const saved = await db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(upload)
        .set({ status: "clean" })
        .where(and(eq(upload.id, row.id), eq(upload.status, "issued")))
        .returning({ id: upload.id });
      if (!claimed) return undefined;
      const [p] = await tx
        .insert(photo)
        .values({
          id: photoId,
          purpose: row.purpose,
          ownerId: row.ownerId,
          objectKey,
          width: clean.width,
          height: clean.height,
          uploadedByLoginId: auth.login.id,
        })
        .returning();
      await tx.insert(jobEvent).values({
        jobId: row.ownerId,
        kind: "photo",
        byLoginId: auth.login.id,
        at,
        data: { photoId, purpose: row.purpose },
      });
      return p!;
    });
    if (!saved) {
      // a parallel complete got there first
      await storage.remove(objectKey);
      return problem(c, 404, "not-found");
    }
    await storage.remove(key);
    const { id, purpose, ownerId, width, height } = saved;
    return c.json({ id, purpose, ownerId, width, height }, 201);
  });

  app.openapi(photoLinkRoute, async (c) => {
    const auth = c.get("auth");
    const { photoId } = c.req.valid("param");
    const [row] = await db.select().from(photo).where(eq(photo.id, photoId));
    if (!row) return problem(c, 404, "not-found");
    const found = await targetFor(db, row.purpose, row.ownerId, "view");
    if (!found || !allowed(auth, found)) return problem(c, 403, "forbidden");

    const expiresAt = new Date(clock.realNow().getTime() + LINK_MS);
    const url = await storage.presignGet(row.objectKey, LINK_MS / 1000);
    return c.json({ url, expiresAt: expiresAt.toISOString() }, 200);
  });
}
