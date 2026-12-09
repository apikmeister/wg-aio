import { addActivity } from "./activity.js";
import { addBackground } from "./background.js";
import { createBuilder } from "./builder.js";
import { addCatalogue, BRANCHES } from "./catalogue.js";
import { STAFF, staffId } from "./people.js";
import { addStory, STORY_START } from "./story.js";

export { STORY_DAY, STORY_START } from "./story.js";
export { SEED_TABLES } from "./rows.js";
export type { Rows } from "./rows.js";

const EXPIRED_SHARE = 0.03;

// every row Reset demo loads; the same input always gives the same rows
export function buildSeed(opts: { passwordHash: string; authSecret: string }) {
  const b = createBuilder({ now: STORY_START, passwordHash: opts.passwordHash, authSecret: opts.authSecret });
  addCatalogue(b.rows);
  for (const p of STAFF) {
    b.addStaff({
      key: p.key,
      id: staffId(p.key),
      name: p.name,
      role: p.role,
      branchId: p.branch ? BRANCHES[p.branch].id : null,
      phone: p.phone,
      email: p.email,
    });
  }
  const story = addStory(b);
  const background = addBackground(b, story);
  b.settle();

  // size the lapsed Customers' old Lots so about 3% of everything issued has expired
  const moves = b.rows.pointsMovement;
  const issued = moves.filter((m) => m.points > 0).reduce((s, m) => s + m.points, 0);
  const expired = -moves.filter((m) => m.type === "expire").reduce((s, m) => s + m.points, 0);
  background.addLapsedLots(Math.round((EXPIRED_SHARE * issued - expired) / (1 - EXPIRED_SHARE)));
  b.settle();

  story.afterSettle();
  const rows = b.finish();
  addActivity(b, rows, story);
  return rows;
}
