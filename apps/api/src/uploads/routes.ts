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
import type { DataSet } from "../cache.js";
import { can } from "../auth/permissions.js";
import type { Login as Actor, Permission, Target } from "../auth/permissions.js";
import type { Db } from "../db/client.js";
import { job, jobEvent, listing, photo, quotationRequest, upload } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { jobTarget } from "../jobs/access.js";
import { MINUTE } from "../time.js";
import { cleanImage } from "./images.js";
import { cleanKey, LINK_EXPIRY_MS, quarantineKey } from "./storage.js";

const UPLOAD_EXPIRY_MS = 5 * MINUTE;

type Purpose = (typeof photo.$inferSelect)["purpose"];
type Action = "add" | "view";
type Ctx = Context<AppEnv>;
type UploadAsk = { purpose: Purpose; ownerId: string; contentType: string; bytes: number };
type Saved = { id: string; purpose: Purpose; ownerId: string; byLoginId: string; at: Date };

// any one of the listed permissions will do, so a Customer and staff can share a photo
type PhotoRules = Record<Action, Permission[]> & {
  owner: (db: Pick<Db, "select">, ownerId: string) => Promise<{ target: Target; closed: boolean } | undefined>;
  saved?: (tx: Pick<Db, "insert">, photo: Saved) => Promise<unknown>;
  // public pages that show the photo, refreshed once it's recorded
  refreshes?: DataSet[];
};

async function jobOwner(db: Pick<Db, "select">, ownerId: string) {
  const [owner] = await db
    .select({
      step: job.step,
      branchId: job.branchId,
      customerId: job.customerId,
      assignedDetailerId: job.assignedDetailerId,
    })
    .from(job)
    .where(eq(job.id, ownerId));
  return owner && { target: jobTarget(owner), closed: false };
}

async function requestOwner(db: Pick<Db, "select">, ownerId: string) {
  const [request] = await db
    .select({
      branchId: quotationRequest.branchId,
      customerId: quotationRequest.customerId,
      status: quotationRequest.status,
    })
    .from(quotationRequest)
    .where(eq(quotationRequest.id, ownerId));
  if (!request) return undefined;
  const { branchId, customerId, status } = request;
  return { target: { branchId, customerId }, closed: status === "closed" };
}

// the showroom has no Branch
async function listingOwner(db: Pick<Db, "select">, ownerId: string) {
  const [row] = await db.select({ id: listing.id }).from(listing).where(eq(listing.id, ownerId));
  return row && { target: {}, closed: false };
}

const jobPhoto = (add: Permission): PhotoRules => ({
  add: [add],
  view: ["job.view"],
  owner: jobOwner,
  saved: (tx, { id, purpose, ownerId, byLoginId, at }) =>
    tx.insert(jobEvent).values({ jobId: ownerId, kind: "photo", byLoginId, at, data: { photoId: id, purpose } }),
});

const PHOTO_RULES: Partial<Record<Purpose, PhotoRules>> = {
  job_before: jobPhoto("job.addPhoto"),
  job_after: jobPhoto("job.addPhoto"),
  job_progress: jobPhoto("job.addPhoto"),
  job_problem: jobPhoto("job.reportProblem"),
  quotation_request: { add: ["quotation.act"], view: ["quotation.view", "quotation.manage"], owner: requestOwner },
  listing: { add: ["showroom.listings"], view: ["showroom.listings"], owner: listingOwner, refreshes: ["listings"] },
};

const issued = (uploadId: string) => and(eq(upload.id, uploadId), eq(upload.status, "issued"));

// a record that isn't there is refused just like someone else's
async function photoAccess(
  db: Pick<Db, "select">,
  actor: Actor | null,
  purpose: Purpose,
  ownerId: string,
  action: Action,
) {
  const rules = PHOTO_RULES[purpose];
  if (!actor || !rules) return "refused";
  const owner = await rules.owner(db, ownerId);
  if (!owner || !rules[action].some((permission) => can(actor, permission, owner.target).ok)) return "refused";
  return action === "add" && owner.closed ? "closed" : "ok";
}

function uploadHandlers(deps: Deps) {
  const { db, clock, storage, cache } = deps;
  const fromNow = (ms: number) => new Date(clock.realNow().getTime() + ms);

  // best effort, so the error that got us here is still the one reported
  const discard = (uploadId: string, keys: string[]) =>
    Promise.allSettled([
      ...keys.map((key) => storage.remove(key)),
      db.update(upload).set({ status: "rejected" }).where(issued(uploadId)),
    ]);

  async function askUpload(c: Ctx, actor: Actor | null, { purpose, ownerId, contentType, bytes }: UploadAsk) {
    const auth = c.get("auth");
    const access = await photoAccess(db, actor, purpose, ownerId, "add");
    if (access === "refused") return problem(c, 403, "forbidden");
    if (access === "closed") return problem(c, 409, "request-closed");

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
    let refreshes: DataSet[] | undefined;

    try {
      const res = await db.transaction(async (tx) => {
        // skipping a locked row means a parallel complete already has it
        const [pending] = await tx.select().from(upload).where(issued(uploadId)).for("update", { skipLocked: true });
        if (!pending) return problem(c, 404, "not-found");
        const access = await photoAccess(tx, actor, pending.purpose, pending.ownerId, "add");
        if (access === "refused") return problem(c, 403, "forbidden");
        if (access === "closed") return problem(c, 409, "request-closed");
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
        await PHOTO_RULES[pending.purpose]?.saved?.(tx, {
          id: photoId,
          purpose: pending.purpose,
          ownerId: pending.ownerId,
          byLoginId: auth.login.id,
          at: await clock.now(tx),
        });
        await tx.update(upload).set({ status: "clean" }).where(eq(upload.id, uploadId));
        await storage.remove(key);
        refreshes = PHOTO_RULES[pending.purpose]?.refreshes;
        const { id, purpose, ownerId, width, height } = saved!;
        return c.json({ id, purpose, ownerId, width, height }, 201);
      });
      if (refreshes) await cache.refresh(refreshes);
      return res;
    } catch (err) {
      if (cleaning) await discard(uploadId, [key, objectKey]);
      throw err;
    }
  }

  async function photoLink(c: Ctx, actor: Actor | null, photoId: string) {
    const [stored] = await db.select().from(photo).where(eq(photo.id, photoId));
    if (!stored) return problem(c, 404, "not-found");
    if ((await photoAccess(db, actor, stored.purpose, stored.ownerId, "view")) !== "ok") {
      return problem(c, 403, "forbidden");
    }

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
