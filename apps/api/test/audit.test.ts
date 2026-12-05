import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuditWriter } from "../src/audit.js";
import { createClock } from "../src/clock.js";
import { startDb } from "./db.js";

let pg: Awaited<ReturnType<typeof startDb>>;
beforeAll(async () => {
  pg = await startDb();
  await pg.owner.query("INSERT INTO demo_state (id, clock_offset_ms) VALUES (1, $1)", [-60 * 60 * 1000]);
}, 120_000);
afterAll(() => pg?.stop());

const realNow = () => new Date("2027-03-01T02:00:00Z");

function writer(salt = "test-salt-test-salt-test-salt-te") {
  const clock = createClock({ db: pg.db, demoMode: true, realNow });
  return createAuditWriter({ db: pg.db, clock, ipSalt: salt, realNow });
}

const rowFor = async (action: string) =>
  (await pg.appPool.query("SELECT * FROM audit_log WHERE action = $1 ORDER BY id", [action])).rows;

describe("the audit writer", () => {
  it("stores both the real time and the Demo Clock time", async () => {
    await writer().write({ action: "job.qc", reason: "passed" }, { clientIp: "203.0.113.7" });
    const [row] = await rowFor("job.qc");
    expect(row.real_at).toEqual(new Date("2027-03-01T02:00:00Z"));
    expect(row.demo_at).toEqual(new Date("2027-03-01T01:00:00Z"));
    expect(row.reason).toBe("passed");
  });

  it("keeps a hash of the client IP, never the IP itself", async () => {
    const w = writer();
    await w.write({ action: "ip.a" }, { clientIp: "203.0.113.7" });
    await w.write({ action: "ip.a" }, { clientIp: "203.0.113.7" });
    await w.write({ action: "ip.a" }, { clientIp: "198.51.100.20" });
    const rows = await rowFor("ip.a");
    expect(JSON.stringify(rows)).not.toContain("203.0.113.7");
    expect(rows[0].ip_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[1].ip_hash).toBe(rows[0].ip_hash);
    expect(rows[2].ip_hash).not.toBe(rows[0].ip_hash);
  });

  it("hashes with a secret salt, so the hash can't be looked up without it", async () => {
    await writer("salt-one-salt-one-salt-one-salt-o").write({ action: "ip.b" }, { clientIp: "203.0.113.7" });
    await writer("salt-two-salt-two-salt-two-salt-t").write({ action: "ip.b" }, { clientIp: "203.0.113.7" });
    const rows = await rowFor("ip.b");
    expect(rows[1].ip_hash).not.toBe(rows[0].ip_hash);
  });

  it("can't be changed or deleted by the app's database role", async () => {
    await writer().write({ action: "points.adjust" }, {});
    await expect(pg.appPool.query("UPDATE audit_log SET reason = 'edited'")).rejects.toThrow(/permission denied/);
    await expect(pg.appPool.query("DELETE FROM audit_log")).rejects.toThrow(/permission denied/);
    await expect(pg.appPool.query("TRUNCATE audit_log")).rejects.toThrow(/permission denied/);
    expect(await rowFor("points.adjust")).toHaveLength(1);
  });
});
