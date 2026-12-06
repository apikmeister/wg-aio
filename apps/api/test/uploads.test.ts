import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as s from "../src/db/schema/index.js";
import { removeUnusedPhotos } from "../src/uploads/cleanup.js";
import { cleanKey } from "../src/uploads/storage.js";
import type { Storage } from "../src/uploads/storage.js";
import { authApp, makeStaff, MINUTE, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";
import { makeJob, makeOrg } from "./fixtures.js";
import type { Org } from "./fixtures.js";
import { postToBucket, useStorage } from "./storage.js";

const pg = useDb();
const bucket = useStorage();
// the bucket, with any of its calls swapped for a failing one
const faults: Partial<Storage> = {};
const storage = new Proxy({} as Storage, {
  get: (_, name: keyof Storage) => faults[name] ?? bucket.storage[name],
});
const t = authApp(pg, {}, () => ({ storage }));

let org: Org;
let manager: string;
beforeAll(async () => {
  org = await makeOrg(pg.db);
  manager = await signInStaff(t, (await makeStaff(pg.db, "branch_manager", org.branch.id)).email!);
});

type Presigned = { uploadId: string; url: string; fields: Record<string, string>; expiresAt: string };
type Photo = { id: string; purpose: string; ownerId: string; width: number; height: number };

const ask = (cookie: string, body: unknown) => t.post("admin", "/api/admin/uploads", { cookie, body });
const complete = (cookie: string, uploadId: string) =>
  t.post("admin", `/api/admin/uploads/${uploadId}/complete`, { cookie });
const link = (cookie: string, photoId: string) => t.get("admin", `/api/admin/photos/${photoId}/link`, { cookie });

async function presign(cookie: string, jobId: string, file: Buffer, contentType = "image/jpeg") {
  const res = await ask(cookie, { purpose: "job_before", ownerId: jobId, contentType, bytes: file.length });
  expect(res.status).toBe(201);
  return (await res.json()) as Presigned;
}

// presign, post to the bucket, complete
async function uploadPhoto(cookie: string, jobId: string, file: Buffer) {
  const presigned = await presign(cookie, jobId, file);
  expect((await postToBucket(presigned, file)).status).toBe(204);
  return { presigned, res: await complete(cookie, presigned.uploadId) };
}

// a phone photo: big, with the camera and where it was taken in its EXIF
const phoneJpeg = (width = 2400, height = 1200) =>
  sharp({ create: { width, height, channels: 3, background: "#c33" } })
    .jpeg()
    .withExif({
      IFD0: { Make: "TestCam", Copyright: "Fiqvis" },
      IFD3: { GPSLatitudeRef: "N", GPSLatitude: "3/1 8/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "101/1 41/1 0/1" },
    })
    .toBuffer();

// the GPS IFD pointer tag 0x8825, little-endian
const hasGps = (exif: Buffer | undefined) => !!exif?.includes(Buffer.from([0x25, 0x88]));

describe("uploading a Job photo", () => {
  it("re-encodes a JPEG with GPS EXIF to a 1600 px WebP with no metadata", async () => {
    const job = await makeJob(pg.db, org);
    const original = await phoneJpeg();
    expect(hasGps((await sharp(original).metadata()).exif)).toBe(true);

    const { presigned, res } = await uploadPhoto(manager, job.id, original);
    expect(res.status).toBe(201);
    const photo = (await res.json()) as Photo;
    expect(photo).toEqual({ id: expect.any(String), purpose: "job_before", ownerId: job.id, width: 1600, height: 800 });

    const linkRes = await link(manager, photo.id);
    expect(linkRes.status).toBe(200);
    const served = await fetch(((await linkRes.json()) as { url: string }).url);
    expect(served.status).toBe(200);
    const meta = await sharp(Buffer.from(await served.arrayBuffer())).metadata();
    expect(meta).toMatchObject({ format: "webp", width: 1600, height: 800 });
    expect(meta.exif).toBeUndefined();
    expect(meta.icc).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(meta.iptc).toBeUndefined();

    expect(await bucket.exists(`quarantine/${presigned.uploadId}`)).toBe(false);
    expect(await bucket.exists(`clean/${photo.id}.webp`)).toBe(true);
    const [row] = await pg.db.select().from(s.upload).where(eq(s.upload.id, presigned.uploadId));
    expect(row?.status).toBe("clean");
  });

  it("rejects a PDF renamed to .jpg by its magic bytes, and deletes it from quarantine", async () => {
    const job = await makeJob(pg.db, org);
    const pdf = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");

    const { presigned, res } = await uploadPhoto(manager, job.id, pdf);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ type: "/problems/upload-rejected" });
    expect(await bucket.exists(`quarantine/${presigned.uploadId}`)).toBe(false);
    const [row] = await pg.db.select().from(s.upload).where(eq(s.upload.id, presigned.uploadId));
    expect(row?.status).toBe("rejected");
    expect(await pg.db.select().from(s.photo).where(eq(s.photo.ownerId, job.id))).toEqual([]);
    // a rejected upload stays closed
    expect((await complete(manager, presigned.uploadId)).status).toBe(404);
  });

  it("rejects bytes that start like a JPEG but aren't one", async () => {
    const job = await makeJob(pg.db, org);
    const fake = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);
    const { presigned, res } = await uploadPhoto(manager, job.id, fake);
    expect(res.status).toBe(422);
    expect(await bucket.exists(`quarantine/${presigned.uploadId}`)).toBe(false);
  });
});

describe("the upload policy", () => {
  const policyOf = (presigned: Presigned) =>
    JSON.parse(Buffer.from(presigned.fields.Policy!, "base64").toString("utf8")) as {
      expiration: string;
      conditions: unknown[];
    };

  it("is refused by the bucket when the file is bigger than asked for", async () => {
    const job = await makeJob(pg.db, org);
    const small = await phoneJpeg(64, 64);
    const presigned = await presign(manager, job.id, small);

    const res = await postToBucket(presigned, Buffer.concat([small, Buffer.alloc(4096)]));
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("EntityTooLarge");
    expect(await bucket.exists(`quarantine/${presigned.uploadId}`)).toBe(false);
    const done = await complete(manager, presigned.uploadId);
    expect(done.status).toBe(409);
    expect(await done.json()).toMatchObject({ type: "/problems/upload-missing" });
  });

  it("caps the size at 8 MB", async () => {
    const job = await makeJob(pg.db, org);
    const body = (bytes: number) => ({ purpose: "job_before", ownerId: job.id, contentType: "image/jpeg", bytes });

    expect((await ask(manager, body(8 * 1024 * 1024 + 1))).status).toBe(400);
    const res = await ask(manager, body(8 * 1024 * 1024));
    expect(res.status).toBe(201);
    expect(policyOf((await res.json()) as Presigned).conditions).toContainEqual([
      "content-length-range",
      1,
      8 * 1024 * 1024,
    ]);
  });

  it("fixes the key, content type and uploader, and lasts 5 minutes", async () => {
    const job = await makeJob(pg.db, org);
    const file = await phoneJpeg(64, 64);
    const res = await ask(manager, { purpose: "job_after", ownerId: job.id, contentType: "image/png", bytes: 999 });
    const presigned = (await res.json()) as Presigned;
    const policy = policyOf(presigned);

    expect(presigned.fields).toMatchObject({ key: `quarantine/${presigned.uploadId}`, "Content-Type": "image/png" });
    expect(policy.conditions).toContainEqual({ key: `quarantine/${presigned.uploadId}` });
    expect(policy.conditions).toContainEqual({ "Content-Type": "image/png" });
    const lasts = new Date(policy.expiration).getTime() - Date.now();
    expect(lasts).toBeGreaterThan(4 * 60_000);
    // the SDK signs on the bucket's clock, which can run a little ahead of ours
    expect(lasts).toBeLessThanOrEqual(5 * 60_000 + 5_000);
    expect(new Date(presigned.expiresAt).getTime() - t.now().getTime()).toBe(5 * 60_000);

    for (const tampered of [
      { key: "clean/mine.webp" },
      { "Content-Type": "text/html" },
      { "x-amz-meta-uploader": "someone-else" },
    ]) {
      expect((await postToBucket(presigned, file, tampered)).status).toBe(403);
    }
    expect(await bucket.keys("")).not.toContain("clean/mine.webp");
  });

  it("keeps the bucket private", async () => {
    const job = await makeJob(pg.db, org);
    const { presigned, res } = await uploadPhoto(manager, job.id, await phoneJpeg(64, 64));
    const photo = (await res.json()) as Photo;
    const { endpoint, bucket: name } = bucket.settings;
    for (const key of [`clean/${photo.id}.webp`, `quarantine/${presigned.uploadId}`]) {
      expect((await fetch(`${endpoint}/${name}/${key}`)).status).toBe(403);
    }
    expect((await fetch(`${endpoint}/${name}?list-type=2`)).status).toBe(403);
  });
});

describe("who may upload and see Job photos", () => {
  let job: typeof s.job.$inferSelect;
  let file: Buffer;
  let allowed: Record<string, string>;
  let refused: Record<string, string>;
  let otherDetailer: string;

  beforeAll(async () => {
    const other = await makeOrg(pg.db);
    job = await makeJob(pg.db, org);
    const detailer = await makeStaff(pg.db, "detailer", org.branch.id);
    otherDetailer = (await makeStaff(pg.db, "detailer", org.branch.id)).id;
    await pg.db.update(s.job).set({ assignedDetailerId: detailer.id }).where(eq(s.job.id, job.id));
    const [owner] = await pg.db.select().from(s.customer).where(eq(s.customer.id, job.customerId));
    const signIn = async (...args: Parameters<typeof makeStaff>) => signInStaff(t, (await makeStaff(...args)).email!);

    file = await phoneJpeg(64, 64);
    allowed = {
      "the Owner": await signIn(pg.db, "owner", null),
      "the Branch Manager": manager,
      "Front Desk": await signIn(pg.db, "front_desk", org.branch.id),
      "the assigned Detailer": await signInStaff(t, detailer.email!),
    };
    refused = {
      Sales: await signIn(pg.db, "sales", null),
      "a Detailer the Job isn't assigned to": await signIn(pg.db, "detailer", org.branch.id),
      "another Branch's Manager": await signIn(pg.db, "branch_manager", other.branch.id),
      "another Branch's Front Desk": await signIn(pg.db, "front_desk", other.branch.id),
      "Staff whose own Customer it is": await signIn(pg.db, "branch_manager", org.branch.id, {
        customerId: owner!.id,
        phone: owner!.phone,
      }),
    };
  });

  const askFor = (cookie: string) =>
    ask(cookie, { purpose: "job_progress", ownerId: job.id, contentType: "image/jpeg", bytes: file.length });

  it("lets the Owner, the Branch's staff and the assigned Detailer upload", async () => {
    for (const [who, cookie] of Object.entries(allowed)) {
      expect((await askFor(cookie)).status, who).toBe(201);
    }
    const { res } = await uploadPhoto(allowed["the assigned Detailer"]!, job.id, file);
    expect(res.status).toBe(201);
    const photo = (await res.json()) as Photo;
    const [row] = await pg.db.select().from(s.photo).where(eq(s.photo.id, photo.id));
    expect(row).toMatchObject({ objectKey: `clean/${photo.id}.webp`, ownerId: job.id });
    const events = await pg.db.select().from(s.jobEvent).where(eq(s.jobEvent.jobId, job.id));
    expect(events).toContainEqual(expect.objectContaining({ kind: "photo", byLoginId: row!.uploadedByLoginId }));
  });

  it("refuses to presign for the wrong role, the wrong Branch and the actor's own Customer", async () => {
    const before = await pg.db.select().from(s.upload).where(eq(s.upload.ownerId, job.id));
    for (const [who, cookie] of Object.entries(refused)) {
      const res = await askFor(cookie);
      expect(res.status, who).toBe(403);
      expect(await res.json(), who).toMatchObject({ type: "/problems/forbidden" });
    }
    expect(await pg.db.select().from(s.upload).where(eq(s.upload.ownerId, job.id))).toHaveLength(before.length);
  });

  it("refuses a photo for another Branch's Job", async () => {
    const elsewhere = await makeJob(pg.db, await makeOrg(pg.db));
    const body = { purpose: "job_before", ownerId: elsewhere.id, contentType: "image/jpeg", bytes: 10 };
    expect((await ask(manager, body)).status).toBe(403);
  });

  it("answers a Job that isn't there exactly like one the caller may not touch", async () => {
    const elsewhere = await makeJob(pg.db, await makeOrg(pg.db));
    const answer = async (cookie: string, ownerId: string) => {
      const res = await ask(cookie, { purpose: "job_before", ownerId, contentType: "image/jpeg", bytes: 10 });
      const body = (await res.json()) as Record<string, unknown>;
      return { status: res.status, body: { ...body, traceId: undefined } };
    };
    const forbidden = await answer(manager, elsewhere.id);
    expect(forbidden.status).toBe(403);
    for (const [who, cookie] of Object.entries({ ...allowed, ...refused })) {
      expect(await answer(cookie, "0190e9a0-0000-7000-8000-000000000000"), who).toEqual(forbidden);
    }
  });

  it("refuses to complete for anyone but the uploader, and leaves the file alone", async () => {
    const presigned = await presign(manager, job.id, file);
    expect((await postToBucket(presigned, file)).status).toBe(204);

    for (const [who, cookie] of Object.entries({ ...refused, "other allowed staff": allowed["Front Desk"]! })) {
      expect((await complete(cookie, presigned.uploadId)).status, who).toBe(403);
    }
    expect(await bucket.exists(`quarantine/${presigned.uploadId}`)).toBe(true);
    expect((await complete(manager, presigned.uploadId)).status).toBe(201);
  });

  it("checks again at completion, so a Detailer taken off the Job can't finish", async () => {
    const solo = await makeJob(pg.db, org);
    const detailer = await makeStaff(pg.db, "detailer", org.branch.id);
    await pg.db.update(s.job).set({ assignedDetailerId: detailer.id }).where(eq(s.job.id, solo.id));
    const cookie = await signInStaff(t, detailer.email!);
    const presigned = await presign(cookie, solo.id, file);
    expect((await postToBucket(presigned, file)).status).toBe(204);

    await pg.db.update(s.job).set({ assignedDetailerId: otherDetailer }).where(eq(s.job.id, solo.id));
    expect((await complete(cookie, presigned.uploadId)).status).toBe(403);
  });

  it("gives photo links only to those who may see the Job", async () => {
    const { res } = await uploadPhoto(manager, job.id, file);
    const photo = (await res.json()) as Photo;
    for (const [who, cookie] of Object.entries(allowed)) {
      expect((await link(cookie, photo.id)).status, who).toBe(200);
    }
    for (const [who, cookie] of Object.entries(refused)) {
      expect((await link(cookie, photo.id)).status, who).toBe(403);
    }
  });

  it("refuses a club session, and no session, on every endpoint", async () => {
    const presigned = await presign(manager, job.id, file);
    const { cookie: club } = await signInByOtp(t, pg.db);
    const body = { purpose: "job_before", ownerId: job.id, contentType: "image/jpeg", bytes: 10 };
    type Site = "club" | "admin";
    const calls = [
      (site: Site, cookie?: string) => t.post(site, "/api/admin/uploads", { cookie, body }),
      (site: Site, cookie?: string) => t.post(site, `/api/admin/uploads/${presigned.uploadId}/complete`, { cookie }),
      (site: Site, cookie?: string) => t.get(site, `/api/admin/photos/${presigned.uploadId}/link`, { cookie }),
    ];
    for (const call of calls) {
      expect((await call("club", club)).status).toBe(403);
      expect((await call("admin", club)).status).toBe(401);
      expect((await call("admin")).status).toBe(401);
    }
    // and there's no club door to the same thing
    expect((await t.post("club", "/api/club/uploads", { cookie: club, body })).status).toBe(404);
  });
});

describe("photo links", () => {
  it("are presigned GETs of the clean copy that last 5 minutes", async () => {
    const job = await makeJob(pg.db, org);
    const { res } = await uploadPhoto(manager, job.id, await phoneJpeg(64, 64));
    const photo = (await res.json()) as Photo;

    const body = (await (await link(manager, photo.id)).json()) as { url: string; expiresAt: string };
    const url = new URL(body.url);
    expect(url.pathname).toBe(`/${bucket.settings.bucket}/clean/${photo.id}.webp`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    expect(new Date(body.expiresAt).getTime() - t.now().getTime()).toBe(5 * 60_000);
  });

  it("are never given for a file still in quarantine", async () => {
    const job = await makeJob(pg.db, org);
    const file = await phoneJpeg(64, 64);
    const presigned = await presign(manager, job.id, file);
    expect((await postToBucket(presigned, file)).status).toBe(204);

    expect((await link(manager, presigned.uploadId)).status).toBe(404);
  });
});

describe("invalid input", () => {
  let jobId: string;
  beforeAll(async () => {
    jobId = (await makeJob(pg.db, org)).id;
  });
  const good = () => ({ purpose: "job_before", ownerId: jobId, contentType: "image/jpeg", bytes: 1000 });

  it("is refused against the contract when asking to upload", async () => {
    const bad: [string, unknown][] = [
      ["an unknown field", { ...good(), key: "clean/mine.webp" }],
      ["a missing field", { purpose: "job_before", ownerId: jobId, contentType: "image/jpeg" }],
      ["a PDF", { ...good(), contentType: "application/pdf" }],
      ["a GIF", { ...good(), contentType: "image/gif" }],
      ["a HEIC, which sharp can't read", { ...good(), contentType: "image/heic" }],
      ["no bytes", { ...good(), bytes: 0 }],
      ["negative bytes", { ...good(), bytes: -1 }],
      ["fractional bytes", { ...good(), bytes: 10.5 }],
      ["bytes as text", { ...good(), bytes: "1000" }],
      ["a target that isn't a uuid", { ...good(), ownerId: "job-1" }],
      ["an unknown purpose", { ...good(), purpose: "avatar" }],
      ["a Listing photo, not wired yet", { ...good(), purpose: "listing" }],
      ["a Quotation Request photo, not wired yet", { ...good(), purpose: "quotation_request" }],
      ["not an object", ["job_before"]],
    ];
    for (const [what, body] of bad) {
      const res = await ask(manager, body);
      expect(res.status, what).toBe(400);
      expect(await res.json(), what).toMatchObject({ type: "/problems/validation" });
    }
    const res = await ask(manager, { ...good(), purpose: "listing" });
    expect(((await res.json()) as { errors: { path: string }[] }).errors).toEqual([
      { path: "purpose", message: expect.any(String) },
    ]);
  });

  it("answers 404 for an upload or photo that isn't there", async () => {
    const nobody = "0190e9a0-0000-7000-8000-000000000000";
    expect((await complete(manager, nobody)).status).toBe(404);
    expect((await link(manager, nobody)).status).toBe(404);
  });

  it("refuses ids that aren't uuids in the path", async () => {
    expect((await complete(manager, "not-a-uuid")).status).toBe(400);
    expect((await link(manager, "not-a-uuid")).status).toBe(400);
  });
});

describe("images sharp won't open", () => {
  it("refuses one over 50 million pixels, however small the file", async () => {
    const job = await makeJob(pg.db, org);
    const huge = await sharp({ create: { width: 8000, height: 8000, channels: 3, background: "#36c" } })
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect(huge.length).toBeLessThan(8 * 1024 * 1024);

    const { presigned, res } = await uploadPhoto(manager, job.id, huge);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ type: "/problems/upload-rejected" });
    expect(await bucket.exists(`quarantine/${presigned.uploadId}`)).toBe(false);
    expect(await pg.db.select().from(s.photo).where(eq(s.photo.ownerId, job.id))).toEqual([]);
  });
});

describe("two completes of the same upload at once", () => {
  it("record one photo, and the other is told the upload is gone", async () => {
    const job = await makeJob(pg.db, org);
    const file = await phoneJpeg(640, 480);
    const presigned = await presign(manager, job.id, file);
    expect((await postToBucket(presigned, file)).status).toBe(204);
    const cleanBefore = await bucket.keys("clean/");

    const results = await Promise.all([complete(manager, presigned.uploadId), complete(manager, presigned.uploadId)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 404]);
    const photo = (await results.find((r) => r.status === 201)!.json()) as Photo;

    expect(await pg.db.select().from(s.photo).where(eq(s.photo.ownerId, job.id))).toHaveLength(1);
    expect(await bucket.exists(`quarantine/${presigned.uploadId}`)).toBe(false);
    const added = (await bucket.keys("clean/")).filter((key) => !cleanBefore.includes(key));
    expect(added).toEqual([`clean/${photo.id}.webp`]);
  });
});

describe("a complete that fails part way", () => {
  let logged: ReturnType<typeof vi.spyOn>;
  beforeAll(() => {
    logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    return () => logged.mockRestore();
  });
  afterEach(() => {
    for (const name of Object.keys(faults) as (keyof Storage)[]) delete faults[name];
    logged.mockClear();
  });

  async function failedComplete() {
    const job = await makeJob(pg.db, org);
    const file = await phoneJpeg(64, 64);
    const presigned = await presign(manager, job.id, file);
    expect((await postToBucket(presigned, file)).status).toBe(204);
    const cleanBefore = await bucket.keys("clean/");
    const res = await complete(manager, presigned.uploadId);
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ type: "/problems/internal" });

    const [row] = await pg.db.select().from(s.upload).where(eq(s.upload.id, presigned.uploadId));
    expect(row?.status).toBe("rejected");
    expect(await pg.db.select().from(s.photo).where(eq(s.photo.ownerId, job.id))).toEqual([]);
    return { presigned, cleanBefore };
  }

  async function expectNothingLeft({ presigned, cleanBefore }: Awaited<ReturnType<typeof failedComplete>>) {
    expect(await bucket.exists(`quarantine/${presigned.uploadId}`)).toBe(false);
    expect(await bucket.keys("clean/")).toEqual(cleanBefore);
  }

  it("removes both objects when writing the clean copy fails after it landed", async () => {
    faults.write = async (...args) => {
      await bucket.storage.write(...args);
      throw new Error("connection reset after the write");
    };
    await expectNothingLeft(await failedComplete());
  });

  it("removes both objects when recording the photo fails", async () => {
    await pg.owner.query("ALTER TABLE photo ADD CONSTRAINT test_no_photo CHECK (false) NOT VALID");
    try {
      await expectNothingLeft(await failedComplete());
    } finally {
      await pg.owner.query("ALTER TABLE photo DROP CONSTRAINT test_no_photo");
    }
  });

  it("still reports the first error when the clean-up fails too", async () => {
    faults.write = () => Promise.reject(new Error("bucket unavailable"));
    faults.remove = () => Promise.reject(new Error("remove failed too"));
    await failedComplete();
    const stack = String(logged.mock.calls.at(-1)?.[1]);
    expect(stack).toContain("bucket unavailable");
    expect(stack).not.toContain("remove failed too");
  });
});

describe("removing photos no Photo row points at", () => {
  it("removes strays from before the cut-off and keeps photos in use", async () => {
    const job = await makeJob(pg.db, org);
    const { res } = await uploadPhoto(manager, job.id, await phoneJpeg(800, 400));
    const inUse = cleanKey(((await res.json()) as Photo).id);
    const stray = cleanKey(randomUUID());
    const odd = "clean/not-a-photo.webp";
    await bucket.put(stray, Buffer.from("left over"));
    await bucket.put(odd, Buffer.from("left over"));
    const sweep = (before: Date) => removeUnusedPhotos({ db: pg.db, storage: bucket.storage }, before);

    await sweep(new Date(Date.now() - 60 * MINUTE));
    expect(await bucket.exists(stray)).toBe(true);

    await sweep(new Date(Date.now() + MINUTE));
    expect(await bucket.exists(stray)).toBe(false);
    expect(await bucket.exists(odd)).toBe(false);
    expect(await bucket.exists(inUse)).toBe(true);
  });
});
