import { describe, expect, it } from "vitest";
import { useDb } from "./db.js";

const pg = useDb();

// every table the spec names
const SPEC_TABLES = [
  "company", "branch", "branch_hours", "closed_date", "bay", "service", "service_rate", "branch_service",
  "customer", "login", "session", "otp_code", "rate_limit", "auth_token",
  "vehicle", "ownership_transfer", "booking_terms_version", "terms_acceptance", "booking", "booking_line",
  "walk_in_entry", "quotation_request", "quotation", "quotation_line", "job", "agreed_work", "agreed_work_line",
  "job_event", "photo", "upload", "payment", "online_checkout", "refund_request", "points_lot", "points_movement",
  "points_movement_lot", "points_hold", "points_hold_lot", "adjustment_request", "tier_change", "reward", "voucher",
  "referral", "warranty", "care_reminder", "listing", "enquiry", "car_sale", "notification", "dev_inbox_message",
  "audit_log", "daily_rollup", "setting", "demo_state", "access_token", "bay_claim",
]; // prettier-ignore

const APPEND_ONLY = ["audit_log", "points_movement", "points_movement_lot"];

const tables = async () =>
  (
    await pg.owner.query<{ name: string }>(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'",
    )
  ).rows.map((r) => r.name);

describe("the schema", () => {
  it("has every table in the spec", async () => {
    expect((await tables()).sort()).toEqual([...SPEC_TABLES].sort());
  });

  it("uses the spec's column names", async () => {
    const { rows } = await pg.owner.query(
      "SELECT 1 FROM information_schema.columns WHERE table_name = 'customer' AND column_name = 'qualifying_points_12m'",
    );
    expect(rows).toHaveLength(1);
  });

  it("gives every table a created_at", async () => {
    const { rows } = await pg.owner.query<{ name: string }>(
      `SELECT t.table_name AS name FROM information_schema.tables t
       WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
         AND NOT EXISTS (SELECT 1 FROM information_schema.columns c
                         WHERE c.table_schema = 'public' AND c.table_name = t.table_name AND c.column_name = 'created_at')`,
    );
    // audit_log has real_at for this
    expect(rows.map((r) => r.name)).toEqual(["audit_log"]);
  });

  // an index starting with the key's first column serves the lookups
  it("indexes every foreign key", async () => {
    const { rows } = await pg.owner.query<{ fk: string }>(
      `SELECT c.conname AS fk FROM pg_constraint c
       WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
         AND NOT EXISTS (
           SELECT 1 FROM pg_index i
           WHERE i.indrelid = c.conrelid
             AND (i.indkey::int2[])[0] = c.conkey[1])`,
    );
    expect(rows.map((r) => r.fk)).toEqual([]);
  });

  it("lets the app role use every table, but only append to the append-only ones", async () => {
    for (const table of await tables()) {
      const can = async (privilege: string) =>
        (await pg.owner.query("SELECT has_table_privilege('wg_api', $1, $2) AS ok", [table, privilege])).rows[0].ok;
      expect(await can("SELECT"), `${table} SELECT`).toBe(true);
      expect(await can("INSERT"), `${table} INSERT`).toBe(true);
      const changes = !APPEND_ONLY.includes(table);
      expect(await can("UPDATE"), `${table} UPDATE`).toBe(changes);
      expect(await can("DELETE"), `${table} DELETE`).toBe(changes);
      expect(await can("TRUNCATE"), `${table} TRUNCATE`).toBe(false);
    }
  });
});
