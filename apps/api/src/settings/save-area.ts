import type { AuditAction } from "@wg/contract";
import type { Context } from "hono";
import type { AppEnv, Deps } from "../app.js";
import { recentlyReauthed } from "../auth/sessions.js";
import type { DataSet } from "../cache.js";
import { actorAudit } from "../http/actor-audit.js";
import { permittedActor } from "../http/permitted.js";
import { problem } from "../http/problem.js";
import { commitOrRefuse } from "../jobs/change.js";
import type { Writer } from "../jobs/change.js";

type Snapshot = Record<string, unknown>;
// a Branch's own area, such as its closed dates, names the Branch
type AreaName = Extract<AuditAction, `settings.${string}`> extends `settings.${infer Name}` ? Name : never;
export type Area = { name: AreaName; needsPassword: boolean; refreshes: DataSet[]; branchId?: string };
type Change<T> = (
  tx: Writer,
  actorId: string,
) => Promise<{ saved: T; changed: { before: Snapshot | null; after: Snapshot } | null }>;

// the rows a save changed, as they were and as they are now; null when nothing changed
export function changedRows<T>(name: string, moved: { was: T | undefined; now: T }[]) {
  if (!moved.length) return null;
  return {
    before: { [name]: moved.flatMap((m) => (m.was === undefined ? [] : [m.was])) },
    after: { [name]: moved.map((m) => m.now) },
  };
}

const areaEditor = (c: Context<AppEnv>, area: Area) =>
  permittedActor(c, "settings.edit", { setting: area.name, ...(area.branchId ? { branchId: area.branchId } : {}) });

// the Owner may read any settings area they may edit
export function mayReadArea(c: Context<AppEnv>, area: Area) {
  const who = areaEditor(c, area);
  return "refused" in who ? who.refused : undefined;
}

export async function saveArea<T>(c: Context<AppEnv>, deps: Deps, area: Area, change: Change<T>) {
  const who = areaEditor(c, area);
  if ("refused" in who) return { refused: who.refused };
  if (area.needsPassword && !recentlyReauthed(c.get("auth").reauthAt, deps.clock.realNow())) {
    return { refused: problem(c, 403, "reauth-required") };
  }
  const record = actorAudit(c, deps.audit, { branchId: area.branchId ?? null, customerId: null });
  const result = await commitOrRefuse(
    deps.db,
    async (tx) => {
      const { saved, changed } = await change(tx, who.actor.id);
      if (changed) await record({ action: `settings.${area.name}`, targetType: "settings", ...changed }, tx);
      return { saved, changed: changed !== null };
    },
    "conflict",
  );
  if ("refused" in result) return { refused: problem(c, 422, result.refused) };
  if (result.done.changed && area.refreshes.length) await deps.cache.refresh(area.refreshes);
  return { saved: result.done.saved };
}
