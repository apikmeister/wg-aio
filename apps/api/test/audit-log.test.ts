import { describe, expect, it } from "vitest";
import type { z } from "zod";
import type { AuditEntryView } from "@wg/contract";
import { json, overHttp, PASSWORD } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { billingWorld, problemType } from "./billing.js";
import { useDb } from "./db.js";
import { gatedApp } from "./demo-support.js";

const pg = useDb();
const t = gatedApp(pg);
const { ids, staff, makeClubCustomer } = billingWorld(pg, t);
const { clockTo } = overHttp(t);

type Entry = z.infer<typeof AuditEntryView>;
type Page = { entries: Entry[]; nextCursor: string | null };

const auditPage = (who: Cookie, query = "") => t.get("admin", `/api/admin/audit?${query}`, { cookie: who.cookie });
const entries = async (who: Cookie, query = "") => {
  const res = await auditPage(who, query);
  expect(res.status, query).toBe(200);
  return (await json<Page>(res)).entries;
};
const adjust = (customerId: string, points: number, who: Cookie = staff.manager, extra = {}) =>
  t.post("admin", "/api/admin/adjustments", {
    cookie: who.cookie,
    body: { customerId, points, category: "goodwill", reason: "Waited too long", ...extra },
  });

describe("the audit log", () => {
  it("shows an entry's real time next to its Demo Clock time, who and what it concerned, and before and after", async () => {
    // the test clock reads 08:00; the Demo Clock is moved two hours ahead of it
    await clockTo("2026-12-12 10:00");
    const m = await makeClubCustomer();
    expect((await adjust(m.customerId, 300)).status).toBe(201);

    const [entry, ...rest] = await entries(staff.owner, `action=points.adjust&customerId=${m.customerId}`);
    expect(rest).toEqual([]);
    expect(entry).toMatchObject({
      action: "points.adjust",
      realAt: "2026-12-12T08:00:00+08:00",
      demoAt: "2026-12-12T10:00:00+08:00",
      actor: { id: staff.manager.id, name: expect.stringMatching(/^Staff \d+$/) },
      approver: null,
      branch: { id: ids.branch, name: { en: expect.stringMatching(/^Branch \d+$/) } },
      customer: { id: m.customerId },
      target: { type: "points_movement", id: expect.any(String) },
      reason: "Waited too long",
      before: { balance: 0 },
      // the new Lot lasts 24 months from the Demo Clock's today
      after: { balance: 300, points: 300, category: "goodwill", expiresAt: "2028-12-12T02:00:00.000Z" },
    });
  });

  it("filters by Demo Clock day, person, Customer and action", async () => {
    const m = await makeClubCustomer();
    const other = await makeClubCustomer();
    await clockTo("2026-12-12 11:00");
    await adjust(m.customerId, 100);
    await clockTo("2026-12-13 09:00");
    await adjust(m.customerId, 200, staff.owner);
    await adjust(other.customerId, 50);

    const points = (list: Entry[]) => list.map((e) => (e.after as { points: number }).points);
    const forM = `action=points.adjust&customerId=${m.customerId}`;
    expect(points(await entries(staff.owner, forM))).toEqual([200, 100]);
    expect(points(await entries(staff.owner, `${forM}&from=2026-12-13`))).toEqual([200]);
    expect(points(await entries(staff.owner, `${forM}&to=2026-12-12`))).toEqual([100]);
    expect(points(await entries(staff.owner, `${forM}&from=2026-12-14`))).toEqual([]);
    expect(points(await entries(staff.owner, `${forM}&actorId=${staff.owner.id}`))).toEqual([200]);
    expect(
      points(await entries(staff.owner, `action=points.adjust&from=2026-12-13&actorId=${staff.manager.id}`)),
    ).toEqual([50]);
    const signIns = await entries(staff.owner, `action=auth.sign_in&actorId=${staff.desk.id}`);
    expect(signIns.length).toBeGreaterThan(0);
    expect(signIns.every((e) => e.action === "auth.sign_in" && e.actor?.id === staff.desk.id)).toBe(true);
  });

  it("finds a person whether they acted or approved", async () => {
    const m = await makeClubCustomer();
    const raised = await json<{ id: string }>(await adjust(m.customerId, 700));
    const approved = await t.post("admin", `/api/admin/adjustments/${raised.id}/decide`, {
      cookie: staff.owner.cookie,
      body: { decision: "approve", password: PASSWORD },
    });
    expect(approved.status).toBe(200);

    const query = `action=points.adjust&customerId=${m.customerId}`;
    for (const person of [staff.manager.id, staff.owner.id]) {
      expect(await entries(staff.owner, `${query}&actorId=${person}`)).toEqual([
        expect.objectContaining({ actor: expect.objectContaining({ id: staff.manager.id }) }),
      ]);
    }
    expect((await entries(staff.owner, `${query}&actorId=${staff.desk.id}`)).length).toBe(0);
  });

  it("pages newest first by Demo Clock time, without repeats or gaps", async () => {
    const all = await entries(staff.owner, "limit=100");
    const demoTimes = all.map((e) => Date.parse(e.demoAt));
    expect(demoTimes).toEqual([...demoTimes].sort((a, b) => b - a));

    const seen: number[] = [];
    let cursor: string | null = null;
    do {
      const query: string = `limit=3${cursor ? `&cursor=${cursor}` : ""}`;
      const page = await json<Page>(await auditPage(staff.owner, query));
      seen.push(...page.entries.map((e) => e.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(all.map((e) => e.id));
  });

  it("gives a Branch Manager only their own Branch's entries, whatever they ask for; the Owner sees all", async () => {
    const m = await makeClubCustomer();
    await adjust(m.customerId, 10);
    await adjust(m.customerId, 20, staff.otherManager);
    await adjust(m.customerId, 30, staff.owner);
    const query = `action=points.adjust&customerId=${m.customerId}`;
    const pointsSeen = async (who: Cookie, extra = "") =>
      (await entries(who, `${query}${extra}`)).map((e) => (e.after as { points: number }).points);

    expect(await pointsSeen(staff.owner)).toEqual([30, 20, 10]);
    expect(await pointsSeen(staff.owner, `&branchId=${ids.otherBranch}`)).toEqual([20]);
    expect(await pointsSeen(staff.manager)).toEqual([10]);
    expect(await pointsSeen(staff.manager, `&branchId=${ids.branch}`)).toEqual([10]);
    expect(await pointsSeen(staff.otherManager)).toEqual([20]);

    const asked = await auditPage(staff.manager, `${query}&branchId=${ids.otherBranch}`);
    expect(asked.status).toBe(403);
    expect(await problemType(asked)).toBe("/problems/forbidden");
    const theirs = await entries(staff.manager, `actorId=${staff.otherManager.id}`);
    expect(theirs).toEqual([]);
    const everything = await entries(staff.manager, "limit=100");
    expect(everything.length).toBeGreaterThan(0);
    expect(everything.every((e) => e.branch?.id === ids.branch)).toBe(true);
  });
});

describe("refusals", () => {
  it("refuses Front Desk, Detailers and Sales", async () => {
    for (const [who, actor] of [
      ["Front Desk", staff.desk],
      ["a Detailer", staff.detailer],
      ["Sales", staff.sales],
    ] as const) {
      const res = await auditPage(actor);
      expect(res.status, who).toBe(403);
      expect(await problemType(res)).toBe("/problems/forbidden");
    }
  });

  it("is only on the admin site, with an admin session", async () => {
    const m = await makeClubCustomer();
    for (const site of ["club", "root"] as const) {
      expect((await t.get(site, "/api/admin/audit", { cookie: staff.owner.cookie })).status).toBe(403);
    }
    expect((await auditPage(m)).status).toBe(401);
    expect((await auditPage({})).status).toBe(401);
  });

  it("rejects invalid input against the contract", async () => {
    for (const query of [
      "from=2026-12-13&to=2026-12-12",
      "from=13-12-2026",
      "actorId=nope",
      "customerId=nope",
      "branchId=nope",
      "action=DROP TABLE",
      "limit=0",
      "limit=101",
      "cursor=nope",
      "phone=+60110000001",
    ]) {
      const res = await auditPage(staff.owner, query);
      expect(res.status, query).toBe(400);
    }
  });
});
