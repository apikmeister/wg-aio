import type { z } from "zod";
import type { NoShowsReport } from "@wg/contract";
import { branchRef } from "../club/branch-ref.js";
import type { Db } from "../db/client.js";
import { mytIso } from "../time.js";
import { branchesFor } from "./payments.js";
import type { Range } from "./ranges.js";
import { snapshot, summed } from "./ranges.js";
import { METRIC } from "./rollups.js";
import { total } from "./sums.js";

type Report = z.infer<typeof NoShowsReport>;

export async function readNoShowsReport(db: Db, range: Range, branchId: string | undefined, now: Date) {
  return snapshot(db, async (tx): Promise<Report | null> => {
    const branches = await branchesFor(tx, branchId);
    if (branchId && !branches.length) return null;
    const { rows, live } = await summed(tx, range, [
      {
        scope: branchId ? { branchId } : "branches",
        prefixes: [METRIC.noShows, METRIC.depositsKept, METRIC.depositsRefunded],
      },
    ]);
    const countsAt = (keep: (branchId: string | null) => boolean) => {
      const sum = (metric: string) => total(rows, (r) => keep(r.branchId) && r.metric === metric);
      return {
        noShows: sum(METRIC.noShows),
        depositsKeptSen: sum(METRIC.depositsKept),
        depositsRefundedSen: sum(METRIC.depositsRefunded),
      };
    };
    return {
      from: range.from,
      to: range.to,
      asOf: mytIso(now),
      live,
      branches: branches.map((b) => ({ branch: branchRef(b), ...countsAt((id) => id === b.id) })),
      totals: countsAt((id) => branches.some((b) => b.id === id)),
    };
  });
}
