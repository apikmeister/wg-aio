import { beforeAll, describe, expect, it } from "vitest";
import { noShowSweep } from "../src/bookings/no-shows.js";
import { playMorning } from "../src/demo/morning.js";
import { createDemoReset } from "../src/demo/reset.js";
import type { DemoReset } from "../src/demo/reset.js";
import { createDueRunner } from "../src/due/runner.js";
import { freshIp, inbox, sessionCookie } from "./auth-support.js";
import { useDb } from "./db.js";
import { both, DEMO, demoApp, enter } from "./demo-support.js";
import { memoryStorage } from "./memory-storage.js";
import { config } from "./support.js";

const pg = useDb();
let resetService: DemoReset;
const t = demoApp(pg, {}, (d) => ({
  demoReset: (ctx) => resetService(ctx),
  storage: memoryStorage().storage,
  runDue: createDueRunner(pg.appPool, [noShowSweep(d)]),
}));

const STORY_DAY = "2026-12-12";

type Item = {
  kind: "booking" | "job";
  id: string;
  start: string;
  end: string;
  status: string;
  vehicle: { make: string | null; model: string | null; plate: string | null };
  clash: boolean;
  detailer?: { id: string; name: string } | null;
};
type Board = {
  bays: { id: string; code: string; items: Item[] }[];
  queue: { id: string; position: number; vehicle: { model: string | null }; estimatedStart: string | null }[];
};

let root: string;
let admin: string;
let cheras: string;

const one = async <T>(sql: string, params: unknown[] = []) => (await pg.owner.query(sql, params)).rows[0] as T;

async function staff(key: string) {
  const res = await t.post("admin", "/api/admin/auth/sign-in", {
    body: { identifier: `${key}@example.test`, password: DEMO.personaPassword },
    cookie: admin,
    ip: freshIp(),
  });
  expect(res.status).toBe(200);
  return both(admin, sessionCookie(res));
}

const board = async (cookie: string) => {
  const res = await t.get("admin", `/api/admin/board?branchId=${cheras}&date=${STORY_DAY}`, { cookie });
  expect(res.status).toBe(200);
  return (await res.json()) as Board;
};
const plan = (b: Board) =>
  Object.fromEntries(
    b.bays.map((bay) => [
      bay.code,
      bay.items
        .filter((i) => i.status !== "no_show")
        .map((i) => `${i.vehicle.model?.split(" ")[0]} ${i.start.slice(11, 16)}-${i.end.slice(11, 16)}`),
    ]),
  );

beforeAll(async () => {
  resetService = createDemoReset({
    databaseUrl: pg.resetUrl,
    personaPassword: DEMO.personaPassword,
    ipSalt: config.ipHashSalt,
    authSecret: config.authSecret,
    realNow: () => t.now(),
  });
  root = await enter(t, "root");
  admin = await enter(t, "admin");
  expect((await t.post("root", "/api/demo/reset", { body: { confirm: "RESET" }, cookie: root })).status).toBe(200);
  cheras = (await one<{ id: string }>("SELECT id FROM branch WHERE code = 'chr'")).id;
  await playMorning(pg.owner);
}, 180_000);

describe("the Saturday morning on the Cheras board", () => {
  it("marks the 10:00 Vios a no-show by 10:40 and keeps its Deposit; the Branch Manager pulls the HR-V into F1", async () => {
    const res = await t.post("root", "/api/demo/clock", {
      body: { setTo: "2026-12-12T10:40:00+08:00" },
      cookie: root,
    });
    expect(res.status).toBe(200);

    const vios = await one<{ status: string; deposit_outcome: string; claims: number }>(
      `SELECT b.status, b.deposit_outcome, (SELECT count(*)::int FROM bay_claim WHERE booking_id = b.id) AS claims
       FROM booking b JOIN vehicle v ON v.id = b.vehicle_id WHERE v.plate = 'WTV 1818'`,
    );
    expect(vios).toEqual({ status: "no_show", deposit_outcome: "kept", claims: 0 });

    const manager = await staff("siewling");
    const before = await board(manager);
    expect(plan(before).F1).toEqual([]);
    expect(before.queue.map((q) => [q.position, q.vehicle.model])).toEqual([
      [1, "HR-V 1.8 V"],
      [2, "Bezza 1.3 AV"],
    ]);

    const f1 = before.bays.find((bay) => bay.code === "F1")!.id;
    const pulled = await t.post("admin", `/api/admin/walk-ins/${before.queue[0]!.id}/assign`, {
      body: { bayId: f1 },
      cookie: manager,
    });
    expect(pulled.status).toBe(200);
    expect(await pulled.json()).toMatchObject({ status: "assigned", job: { bayCode: "F1" } });

    const b = await board(await staff("nadia"));
    expect(plan(b).F1).toEqual(["HR-V 10:40-12:10"]);
    expect(b.queue.map((q) => [q.position, q.vehicle.model])).toEqual([[2, "Bezza 1.3 AV"]]);

    const hrvOwner = await one<{ phone: string }>(
      "SELECT c.phone FROM customer c JOIN vehicle v ON v.owner_customer_id = c.id WHERE v.plate = 'VHR 5061'",
    );
    const [turn] = await inbox(pg.db, hrvOwner.phone);
    expect(turn).toMatchObject({ channel: "whatsapp", event: "walk_in.your_turn" });
    expect(turn!.body).toContain("F1");
  });

  it("moves the CX-5 to F1 at the same time when the Branch Manager adds an hour to the Axia", async () => {
    const manager = await staff("siewling");
    const axia = (await board(manager)).bays
      .find((b) => b.code === "G1")!
      .items.find((i) => i.vehicle.plate === "BPP 7350")!;
    expect(axia).toMatchObject({ kind: "job", status: "in_progress", detailer: { name: "Wei Jie" } });

    const res = await t.post("admin", `/api/admin/jobs/${axia.id}/extend`, { body: { steps: 2 }, cookie: manager });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { end: string; moved: { bayCode: string }[]; clash: unknown };
    expect(body).toMatchObject({ end: "2026-12-12T14:00:00+08:00", moved: [{ bayCode: "F1" }], clash: null });

    const after = plan(await board(manager));
    expect(after.G1).toEqual(["Axia 10:00-14:00"]);
    expect(after.F1).toEqual(["HR-V 10:40-12:10", "CX-5 13:00-16:30"]);

    const cx5Owner = await one<{ phone: string }>(
      "SELECT c.phone FROM customer c JOIN vehicle v ON v.owner_customer_id = c.id WHERE v.plate = 'VCX 5520'",
    );
    const [moved] = await inbox(pg.db, cx5Owner.phone);
    expect(moved).toMatchObject({ channel: "whatsapp", event: "booking.moved" });
    expect(moved!.body).toContain("F1");

    const audit = await one<{ actor: string; before: { bayCode: string }; after: { bayCode: string } }>(
      `SELECT l.staff_display_name AS actor, a.before, a.after FROM audit_log a JOIN login l ON l.id = a.actor_login_id
       WHERE a.action = 'booking.auto_move'`,
    );
    expect(audit).toMatchObject({ actor: "Siew Ling", before: { bayCode: "G1" }, after: { bayCode: "F1" } });
  });
});
