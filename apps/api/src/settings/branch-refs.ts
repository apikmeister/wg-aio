import { inArray } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { branch } from "../db/schema/index.js";
import { branchesByName, branchName } from "../branches/lookups.js";
import { Conflict } from "../jobs/change.js";

// the Branches a settings table labels its rows with
export async function branchRefs(db: Db) {
  return (await branchesByName(db, branchName)).map(({ id, code, name }) => ({ id, code, name }));
}

// refuses the save when any of these Branches isn't there
export async function knownBranches(tx: Pick<Db, "select">, ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return;
  const found = await tx.select({ id: branch.id }).from(branch).where(inArray(branch.id, unique));
  if (found.length !== unique.length) throw new Conflict("unknown-branch");
}
