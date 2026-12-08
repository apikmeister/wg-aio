import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import type { AdjustmentView, AuditEntryView } from "@wg/contract";
import { createDemoReset } from "../src/demo/reset.js";
import type { DemoReset } from "../src/demo/reset.js";
import { freshIp, json, sessionCookie } from "./auth-support.js";
import { useDb } from "./db.js";
import { DEMO, gatedApp } from "./demo-support.js";
import { memoryStorage } from "./memory-storage.js";
import { config } from "./support.js";

// the seeded morning: Siew Ling's +800 is waiting for the Owner
const pg = useDb();
const bucket = memoryStorage();
let resetService: DemoReset;
const t = gatedApp(pg, () => ({ demoReset: (ctx) => resetService(ctx), storage: bucket.storage }));

type Adjustment = z.infer<typeof AdjustmentView>;
type Entry = z.infer<typeof AuditEntryView>;

async function persona(identifier: string) {
  const res = await t.post("admin", "/api/admin/auth/sign-in", {
    body: { identifier, password: DEMO.personaPassword },
    ip: freshIp(),
  });
  expect(res.status).toBe(200);
  return { cookie: sessionCookie(res)! };
}

let owner: { cookie: string };
let siewLing: { cookie: string };

beforeAll(async () => {
  resetService = createDemoReset({
    databaseUrl: pg.resetUrl,
    personaPassword: DEMO.personaPassword,
    ipSalt: config.ipHashSalt,
    realNow: () => t.now(),
  });
  expect((await t.post("root", "/api/demo/reset", { body: { confirm: "RESET" } })).status).toBe(200);
  owner = await persona("owner@example.test");
  siewLing = await persona("siewling@example.test");
}, 120_000);

const pending = async (who: { cookie: string }) =>
  (
    await json<{ adjustments: Adjustment[] }>(
      await t.get("admin", "/api/admin/adjustments?status=pending", { cookie: who.cookie }),
    )
  ).adjustments;

describe("Siew Ling's +800 Compensation", () => {
  it("waits in both her queue and the Owner's, and only the Owner can decide it", async () => {
    const [mine] = await pending(siewLing);
    expect(mine).toMatchObject({
      points: 800,
      category: "compensation",
      status: "pending",
      requester: { name: "Siew Ling" },
      branch: { name: { en: expect.stringContaining("Cheras") } },
      canApprove: false,
      canReject: false,
    });
    expect(await pending(owner)).toEqual([{ ...mine, canApprove: true, canReject: true }]);
  });

  it("is approved by the Owner with their password, and the Customer's Points go up by 800", async () => {
    const [waiting] = await pending(owner);
    const res = await t.post("admin", `/api/admin/adjustments/${waiting!.id}/decide`, {
      cookie: owner.cookie,
      body: { decision: "approve", password: DEMO.personaPassword },
    });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ status: "applied", decidedBy: { name: "Owner (demo)" } });
    expect(await pending(owner)).toEqual([]);

    // Siew Ling sees her request and its approval in her own Branch's audit log
    const query = `customerId=${waiting!.customer.id}&action=points.adjust`;
    const res2 = await t.get("admin", `/api/admin/audit?${query}`, { cookie: siewLing.cookie });
    const [entry] = (await json<{ entries: Entry[] }>(res2)).entries;
    expect(entry).toMatchObject({
      actor: { name: "Siew Ling" },
      approver: { name: "Owner (demo)" },
      reason: waiting!.reason,
      after: { points: 800, category: "compensation" },
    });
    const { balance: before } = entry!.before as { balance: number };
    expect(entry!.after).toMatchObject({ balance: before + 800 });
  });
});
