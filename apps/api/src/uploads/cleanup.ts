import { and, eq, inArray, lt } from "drizzle-orm";
import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import { photo, upload } from "../db/schema/index.js";
import type { DueJob } from "../due/runner.js";
import { DAY } from "../time.js";
import { CLEAN, QUARANTINE } from "./storage.js";
import type { Storage } from "./storage.js";

// real time, like the bucket's own timestamps
export function quarantineCleanup(deps: { db: Db; clock: Clock; storage: Storage }): DueJob {
  return {
    name: "quarantine cleanup",
    async run() {
      const cutoff = new Date(deps.clock.realNow().getTime() - DAY);
      for (const key of await deps.storage.keysOlderThan(QUARANTINE, cutoff)) await deps.storage.remove(key);
      await deps.db
        .update(upload)
        .set({ status: "rejected" })
        .where(and(eq(upload.status, "issued"), lt(upload.expiresAt, cutoff)));
    },
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const photoIdOf = (key: string) => key.slice(CLEAN.length).replace(/\.webp$/, "");

// only objects from before `before`, so a photo being completed right now keeps its file
export async function removeUnusedPhotos(deps: { db: Db; storage: Storage }, before: Date) {
  const keys = await deps.storage.keysOlderThan(CLEAN, before);
  const ids = keys.map(photoIdOf).filter((id) => UUID.test(id));
  const used = new Set<string>();
  for (let i = 0; i < ids.length; i += 1000) {
    const rows = await deps.db
      .select({ id: photo.id })
      .from(photo)
      .where(inArray(photo.id, ids.slice(i, i + 1000)));
    for (const r of rows) used.add(r.id);
  }
  for (const key of keys) if (!used.has(photoIdOf(key))) await deps.storage.remove(key);
}
