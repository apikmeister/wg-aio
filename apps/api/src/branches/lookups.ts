import { asc, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Translated } from "@wg/contract";
import type { Db } from "../db/client.js";
import { branch } from "../db/schema/index.js";

export const branchName = { id: branch.id, code: branch.code, name: branch.name, doesFilm: branch.doesFilm };

export async function branchesByName<T extends typeof branchName>(db: Db, fields: T) {
  const rows = await db
    .select(fields)
    .from(branch)
    .orderBy(asc(sql`${branch.name}->>'en'`), asc(branch.code));
  return rows.map((b) => ({ ...b, name: b.name as z.infer<typeof Translated> }));
}

export const memberBranches = (db: Db) =>
  branchesByName(db, {
    ...branchName,
    appointmentRecommended: branch.appointmentRecommended,
  });
