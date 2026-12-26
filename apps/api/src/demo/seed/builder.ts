import { lastReminderDue } from "../../club/lots-due.js";
import { voucherReminderAt } from "../../club/reminders-due.js";
import { voucherTokenHash } from "../../club/vouchers.js";
import { tierCheckAt } from "../../club/schedule.js";
import { SEN_PER_POINT } from "../../points.js";
import { DAY, MINUTE } from "../../time.js";
import {
  bayId,
  bayTypeFor,
  baysThatTake,
  BRANCHES,
  COMPANY,
  hoursOn,
  minutes,
  priceSen,
  serviceId,
  SERVICES,
  termsAt,
} from "./catalogue.js";
import type { BranchCode, ServiceCode, Size } from "./catalogue.js";
import type { Language } from "./people.js";
import { emptyRows } from "./rows.js";
import type { Row } from "./rows.js";
import { addDays, addMonths, at, dayOf, plus, rng, seedHash, seedId } from "./util.js";

export type Tier = "silver" | "gold" | "platinum" | "black";
export const TIER_RULES: Record<Tier, { pct: number; mult: number; min: number; max: number }> = {
  silver: { pct: 0, mult: 1, min: 0, max: 3000 },
  gold: { pct: 5, mult: 1.25, min: 3000, max: 10000 },
  platinum: { pct: 10, mult: 1.5, min: 10000, max: 30000 },
  black: { pct: 15, mult: 2, min: 30000, max: Infinity },
};

const MIGRATED_AT = at("2025-11-01", "09:00");
const JOB_LOCK = 7 * DAY;
const CAR_LOCK = 14 * DAY;

export type CustomerSpec = {
  key: string;
  name: string;
  phone: string;
  language: Language;
  tier: Tier;
  earlier?: { tier: Tier; until: Date };
  claimed: boolean;
  blackInvitedUntil?: Date;
  joinedAt: Date;
  spendBudget?: number;
  id?: string;
  loginId?: string;
};

type LotState = Row<"pointsLot"> & { id: string; remaining: number; frozen?: boolean };

export type Customer = {
  id: string;
  loginId: string | null;
  spec: CustomerSpec;
  row: Row<"customer">;
  lots: LotState[];
  spendUsed: number;
  firstCollected?: Date;
  acceptedTerms?: Set<string>;
};

export type Vehicle = { id: string; ownerId: string | null; size: Size; label: string; plate: string | null };

export type QuoteLine = { service: ServiceCode; label: string; priceSen: number };

export type VisitPlan = {
  key: string;
  branch: BranchCode;
  customer: Customer;
  vehicle: Vehicle;
  services: ServiceCode[];
  quote?: { lines: QuoteLine[]; daysNeeded: number; issuedBy: string; issuedAt: Date; coverage: string };
  start: Date;
  end: Date;
  bay: string;
  source: "online" | "staff" | "walkin";
  depositOnline: boolean;
  outcome: "collected" | "no_show" | "booked";
  bookedAt: Date;
  // Points spent at checkout; "auto" lets a background Customer decide
  spend: number | "auto";
  detailer?: string;
  warranty?: { product: string; coverage: string };
};

type Event =
  | { at: Date; seq: number; kind: "visit"; plan: VisitPlan }
  | {
      at: Date;
      seq: number;
      kind: "migration";
      customer: Customer;
      key: string;
      amount: number;
      earnedAt: Date;
    }
  | {
      at: Date;
      seq: number;
      kind: "carSale";
      customer: Customer;
      carSaleId: string;
      netSen: number;
      soldBy: string;
    }
  | {
      at: Date;
      seq: number;
      kind: "reward";
      customer: Customer;
      voucherId: string;
      points: number;
      companyId: string;
    };

export type Happening = {
  at: Date;
  kind:
    | "booking.created"
    | "job.checked_in"
    | "job.ready"
    | "job.collected"
    | "payment"
    | "points.earn"
    | "points.spend"
    | "points.expire";
  customer: Customer;
  branch?: BranchCode;
  plan?: VisitPlan;
  targetId?: string;
  amount?: number;
  actor?: string | null;
};

export const tierAt = (c: Customer, t: Date) =>
  c.spec.earlier && t < c.spec.earlier.until ? c.spec.earlier.tier : c.spec.tier;

const expiryRun = (expiresAt: Date) => {
  const run = at(dayOf(expiresAt), "00:05");
  return run >= expiresAt ? run : at(addDays(dayOf(expiresAt), 1), "00:05");
};

const REFERRAL_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function createBuilder(opts: { now: Date; passwordHash: string; authSecret: string }) {
  const rows = emptyRows();
  const now = opts.now;
  const customers: Customer[] = [];
  const events: Event[] = [];
  const happenings: Happening[] = [];
  const occupancy = new Map<string, [number, number][]>();
  const refRng = rng("referral-codes");
  const methodRng = rng("payment-methods");
  const deal = <T>(shares: [T, number][]) => methodRng.shuffle(shares.flatMap(([m, n]) => Array<T>(n).fill(m)));
  const counterDeck = deal<"duitnow_qr" | "credit_card" | "debit_card">([
    ["duitnow_qr", 55],
    ["credit_card", 28],
    ["debit_card", 17],
  ]);
  const onlineDeck = deal<"duitnow_qr" | "fpx" | "card">([
    ["duitnow_qr", 5],
    ["fpx", 3],
    ["card", 2],
  ]);
  let counterN = 0;
  let onlineN = 0;
  let seq = 0;
  let jobN = 0;
  let bookingN = 0;

  function referralCode() {
    return Array.from({ length: 8 }, () => refRng.pick([...REFERRAL_ALPHABET])).join("");
  }

  function addCustomer(spec: CustomerSpec): Customer {
    const id = spec.id ?? seedId(`customer:${spec.key}`);
    const row: Row<"customer"> = {
      id,
      phone: spec.phone,
      name: spec.name,
      messageLanguage: spec.language,
      tier: spec.tier,
      blackInvitedUntil: spec.blackInvitedUntil ?? null,
      referralCode: referralCode(),
    };
    rows.customer.push(row);
    let loginId: string | null = null;
    if (spec.claimed) {
      loginId = spec.loginId ?? seedId(`login:customer:${spec.key}`);
      rows.login.push({
        id: loginId,
        phone: spec.phone,
        customerId: id,
        uiLanguage: spec.language,
        staffActive: false,
      });
    }
    const c: Customer = { id, loginId, spec, row, lots: [], spendUsed: 0 };
    customers.push(c);
    return c;
  }

  function addStaff(p: {
    key: string;
    id: string;
    name: string;
    role: Row<"login">["staffRole"];
    branchId: string | null;
    phone: string;
    email: string;
  }) {
    rows.login.push({
      id: p.id,
      phone: p.phone,
      email: p.email,
      emailVerifiedAt: MIGRATED_AT,
      passwordHash: opts.passwordHash,
      staffRole: p.role,
      staffBranchId: p.branchId,
      staffDisplayName: p.name,
      staffActive: true,
      uiLanguage: "en",
    });
  }

  function addVehicle(
    owner: Customer | null,
    v: { key: string; make: string; model: string; size: Size; plate: string | null; colour: string; year: number },
  ): Vehicle {
    const id = seedId(`vehicle:${v.key}`);
    rows.vehicle.push({
      id,
      ownerCustomerId: owner?.id ?? null,
      plate: v.plate,
      make: v.make,
      model: v.model,
      colour: v.colour,
      year: v.year,
      sizeClass: v.size,
      isStock: !owner,
    });
    return { id, ownerId: owner?.id ?? null, size: v.size, label: `${v.make} ${v.model}`, plate: v.plate };
  }

  const isFree = (bay: string, s: Date, e: Date) =>
    !(occupancy.get(bay) ?? []).some(([a, b]) => a < e.getTime() && s.getTime() < b);

  function reserve(bay: string, s: Date, e: Date, what: string) {
    if (!isFree(bay, s, e)) throw new Error(`seed clash on a Bay: ${what}`);
    const list = occupancy.get(bay) ?? [];
    list.push([s.getTime(), e.getTime()]);
    occupancy.set(bay, list);
  }

  // work only counts while the Branch is open; the Bay stays blocked overnight
  function finishAfter(branch: BranchCode, start: Date, workMin: number) {
    let left = workMin * MINUTE;
    let cursor = start;
    let day = dayOf(start);
    for (let guard = 0; guard < 60; guard++) {
      const h = hoursOn(branch, day);
      if (h && cursor < h.close) {
        const from = cursor > h.open ? cursor : h.open;
        const take = Math.min(left, h.close.getTime() - from.getTime());
        left -= take;
        if (left <= 0) return plus(from, take);
      }
      day = addDays(day, 1);
      cursor = at(day);
    }
    throw new Error("seed job never finishes");
  }

  function finishAfterDays(branch: BranchCode, start: Date, days: number) {
    let day = dayOf(start);
    let n = 0;
    for (let guard = 0; guard < 60; guard++) {
      const h = hoursOn(branch, day);
      if (h && ++n === days) return h.close;
      day = addDays(day, 1);
    }
    throw new Error("seed job never finishes");
  }

  const workMinutes = (services: ServiceCode[], size: Size) =>
    Math.ceil(services.reduce((m, s) => m + minutes(s, size), 0) / 30) * 30;

  function endFor(branch: BranchCode, start: Date, services: ServiceCode[], size: Size, daysNeeded?: number) {
    return daysNeeded
      ? finishAfterDays(branch, start, daysNeeded)
      : finishAfter(branch, start, workMinutes(services, size));
  }

  function findSlot(
    branch: BranchCode,
    day: string,
    services: ServiceCode[],
    size: Size,
    preferMin: number,
    daysNeeded?: number,
  ): { bay: string; start: Date; end: Date } | undefined {
    const h = hoursOn(branch, day);
    if (!h) return undefined;
    const types = baysThatTake(bayTypeFor(services));
    const candidates = BRANCHES[branch].bays.filter(([, t]) => types.includes(t)).map(([code]) => code);
    const open = h.open.getTime();
    const lastStart = h.close.getTime() - 30 * MINUTE;
    const first = Math.max(open, open + Math.floor(preferMin / 30) * 30 * MINUTE);
    for (let s = first; s <= lastStart; s += 30 * MINUTE) {
      const start = new Date(s);
      const end = endFor(branch, start, services, size, daysNeeded);
      // work that fits in a day stays inside it
      if (!daysNeeded && workMinutes(services, size) * MINUTE <= h.close.getTime() - open && end > h.close) break;
      for (const bay of candidates) if (isFree(bayId(branch, bay), start, end)) return { bay, start, end };
    }
    return undefined;
  }

  function addVisit(plan: VisitPlan) {
    if (plan.outcome !== "no_show") reserve(bayId(plan.branch, plan.bay), plan.start, plan.end, plan.key);
    events.push({ at: plan.end, seq: seq++, kind: "visit", plan });
  }

  function counterMethod() {
    return counterDeck[counterN++ % counterDeck.length]!;
  }
  function onlineMethod() {
    return onlineDeck[onlineN++ % onlineDeck.length]!;
  }

  function priceOf(plan: VisitPlan, t: Date) {
    const pct = TIER_RULES[tierAt(plan.customer, t)].pct;
    const lines = plan.services.map((code) => {
      const list = priceSen(code, plan.vehicle.size);
      return { code, list, net: (list * (100 - pct)) / 100, min: minutes(code, plan.vehicle.size) };
    });
    const quoteTotal = plan.quote?.lines.reduce((s, l) => s + l.priceSen, 0) ?? 0;
    const bill = lines.reduce((s, l) => s + l.net, 0) + quoteTotal;
    const listTotal = lines.reduce((s, l) => s + l.list, 0) + quoteTotal;
    let deposit = 0;
    if (plan.source !== "walkin") deposit = plan.quote ? Math.round(quoteTotal * 0.3) : bill >= 30000 ? 10000 : 0;
    return { lines, quoteTotal, bill, listTotal, deposit };
  }

  const spendable = (c: Customer, t: Date) =>
    c.lots.filter((l) => !l.frozen && l.availableAt <= t && l.expiresAt > t && l.remaining > 0);
  const balance = (c: Customer, t: Date) => spendable(c, t).reduce((s, l) => s + l.remaining, 0);

  function movement(
    c: Customer,
    m: Omit<Row<"pointsMovement">, "id" | "customerId" | "balanceAfter" | "sourceKey"> & { key: string },
    touched: [LotState, number][],
  ) {
    const id = seedId(`movement:${m.key}`);
    const { key, ...rest } = m;
    rows.pointsMovement.push({
      ...rest,
      id,
      customerId: c.id,
      balanceAfter: balance(c, plus(m.at, 1)),
      sourceKey: `seed:${key}`,
    });
    for (const [lot, points] of touched) rows.pointsMovementLot.push({ movementId: id, lotId: lot.id, points });
    return id;
  }

  function expireDue(c: Customer, t: Date) {
    for (const lot of c.lots) {
      if (lot.remaining <= 0 || lot.frozen) continue;
      const run = expiryRun(lot.expiresAt);
      if (run > t) continue;
      const left = lot.remaining;
      lot.remaining = 0;
      movement(
        c,
        {
          key: `expire:${lot.id}`,
          type: "expire",
          category: "scheduled_expiry",
          points: -left,
          companyId: lot.companyId,
          at: run,
          linkedType: "points_lot",
          linkedId: lot.id,
        },
        [[lot, -left]],
      );
      happenings.push({ at: run, kind: "points.expire", customer: c, amount: left, targetId: lot.id });
    }
  }

  function spend(
    c: Customer,
    points: number,
    t: Date,
    m: { key: string; category: Row<"pointsMovement">["category"]; companyId: string; branchId?: string | null },
    link: { type: string; id: string },
  ) {
    if (points <= 0) return;
    if (points % 20 !== 0 || points < 100) throw new Error(`seed spend of ${points} breaks the steps`);
    const lots = spendable(c, t).sort(
      (a, b) => a.expiresAt.getTime() - b.expiresAt.getTime() || a.earnedAt.getTime() - b.earnedAt.getTime(),
    );
    let left = points;
    const touched: [LotState, number][] = [];
    for (const lot of lots) {
      if (left === 0) break;
      const take = Math.min(left, lot.remaining);
      lot.remaining -= take;
      left -= take;
      touched.push([lot, -take]);
    }
    if (left > 0) throw new Error(`seed spend of ${points} is more than ${c.spec.name} has`);
    movement(
      c,
      {
        key: m.key,
        type: "spend",
        category: m.category,
        points: -points,
        companyId: m.companyId,
        branchId: m.branchId ?? null,
        at: t,
        linkedType: link.type,
        linkedId: link.id,
      },
      touched,
    );
    happenings.push({ at: t, kind: "points.spend", customer: c, amount: points, targetId: link.id });
  }

  function earn(
    c: Customer,
    lot: Omit<LotState, "id" | "customerId" | "remaining" | "status" | "sourceKey"> & { key: string },
    m: { type: "earn" | "adjust"; category: Row<"pointsMovement">["category"]; at: Date; link?: [string, string] },
  ) {
    if (lot.amount <= 0) return;
    const { key, ...rest } = lot;
    const state: LotState = {
      ...rest,
      id: seedId(`lot:${key}`),
      customerId: c.id,
      remaining: lot.amount,
      status: "available",
      sourceKey: `seed:lot:${key}`,
    };
    c.lots.push(state);
    movement(
      c,
      {
        key: `earn:${key}`,
        type: m.type,
        category: m.category,
        points: lot.amount,
        companyId: lot.companyId,
        at: m.at,
        linkedType: m.link?.[0] ?? null,
        linkedId: m.link?.[1] ?? null,
      },
      [[state, lot.amount]],
    );
    happenings.push({ at: m.at, kind: "points.earn", customer: c, amount: lot.amount, targetId: state.id });
    return state;
  }

  const frontDesk = (branch: BranchCode) => seedId(`login:staff:${FRONT_DESK[branch]}`);

  function settleVisit(plan: VisitPlan) {
    const c = plan.customer;
    const branchId = BRANCHES[plan.branch].id;
    const price = priceOf(plan, plan.start);
    const bookingId = plan.source === "walkin" ? null : seedId(`booking:${plan.key}`);
    const jobId = plan.outcome === "collected" ? seedId(`job:${plan.key}`) : null;
    const desk = frontDesk(plan.branch);
    const range = `[${plan.start.toISOString()},${plan.end.toISOString()})`;

    if (bookingId) {
      const online = plan.source === "online";
      const accepted = (c.acceptedTerms ??= new Set());
      const terms = online || jobId ? termsAt(online ? plan.bookedAt : plan.start) : null;
      if (terms && !accepted.has(terms)) {
        rows.termsAcceptance.push(
          online
            ? { customerId: c.id, termsVersionId: terms, acceptedAt: plan.bookedAt, channel: "online" }
            : {
                customerId: c.id,
                termsVersionId: terms,
                acceptedAt: plan.start,
                channel: "at_checkin",
                recordedByLoginId: desk,
              },
        );
        accepted.add(terms);
      }
      const status = plan.outcome === "collected" ? "checked_in" : plan.outcome === "no_show" ? "no_show" : "confirmed";
      rows.booking.push({
        id: bookingId,
        code: `B${String(++bookingN).padStart(6, "0")}`,
        branchId,
        bayId: bayId(plan.branch, plan.bay),
        timeRange: range,
        customerId: c.id,
        vehicleId: plan.vehicle.id,
        kind: plan.quote ? "quotation_work" : "service",
        status,
        sizeClass: plan.vehicle.size,
        termsVersionId: terms,
        quotationId: plan.quote ? seedId(`quotation:${plan.key}`) : null,
        depositRequiredSen: price.deposit,
        depositOutcome: price.deposit
          ? status === "checked_in"
            ? "applied"
            : status === "no_show"
              ? "kept"
              : null
          : null,
        source: online ? "online" : "staff",
        createdByLoginId: online ? c.loginId! : desk,
        qrTokenHash: seedHash(`booking-qr:${plan.key}`),
      });
      let seqN = 0;
      for (const l of price.lines) {
        rows.bookingLine.push({
          id: seedId(`booking-line:${plan.key}:${seqN}`),
          bookingId,
          seq: seqN++,
          serviceId: serviceId(l.code),
          priceSen: l.list,
          durationMin: l.min,
        });
      }
      for (const [i, q] of (plan.quote?.lines ?? []).entries()) {
        rows.bookingLine.push({
          id: seedId(`booking-line:${plan.key}:${seqN}`),
          bookingId,
          seq: seqN++,
          serviceId: serviceId(q.service),
          quotationLineId: seedId(`quotation-line:${plan.key}:${i}`),
          priceSen: q.priceSen,
          durationMin: plan.quote!.daysNeeded * 8 * 60,
        });
      }
      if (plan.outcome === "booked") {
        rows.bayClaim.push({
          id: seedId(`claim:${plan.key}`),
          bayId: bayId(plan.branch, plan.bay),
          timeRange: range,
          bookingId,
        });
      }
      happenings.push({
        at: plan.bookedAt,
        kind: "booking.created",
        customer: c,
        branch: plan.branch,
        plan,
        targetId: bookingId,
      });
      if (price.deposit) {
        const depositOnline = online && plan.depositOnline;
        rows.payment.push({
          id: seedId(`payment:deposit:${plan.key}`),
          bookingId,
          companyId: COMPANY.detailing,
          branchId,
          kind: "deposit",
          channel: depositOnline ? "online" : "counter",
          method: depositOnline ? onlineMethod() : counterMethod(),
          amountSen: price.deposit,
          status: "succeeded",
          recordedByLoginId: depositOnline ? null : desk,
          paidAt: plan.bookedAt,
          sourceKey: `seed:deposit:${plan.key}`,
        });
        happenings.push({
          at: plan.bookedAt,
          kind: "payment",
          customer: c,
          branch: plan.branch,
          amount: price.deposit,
          plan,
        });
      }
    }

    if (!jobId) return;
    if (plan.quote) addQuotation(plan);
    const detailer = plan.detailer ?? DETAILERS[plan.branch][jobN % DETAILERS[plan.branch].length]!;
    const detailerId = seedId(`login:staff:${detailer}`);
    rows.job.push({
      id: jobId,
      code: `J${String(++jobN).padStart(6, "0")}`,
      branchId,
      bayId: bayId(plan.branch, plan.bay),
      bookingId,
      customerId: c.id,
      vehicleId: plan.vehicle.id,
      step: "collected",
      sizeClass: plan.vehicle.size,
      mileageKm: 8000 + ((jobN * 7919) % 90000),
      assignedDetailerId: detailerId,
      occupiedRange: range,
      collectedAt: plan.end,
    });
    rows.bayClaim.push({
      id: seedId(`claim:${plan.key}`),
      bayId: bayId(plan.branch, plan.bay),
      timeRange: range,
      jobId,
    });
    const awId = seedId(`agreed-work:${plan.key}`);
    rows.agreedWork.push({
      id: awId,
      jobId,
      version: 1,
      status: "agreed",
      totalSen: price.listTotal,
      decidedAt: plan.start,
    });
    price.lines.forEach((l, i) =>
      rows.agreedWorkLine.push({
        id: seedId(`agreed-work-line:${plan.key}:${i}`),
        agreedWorkId: awId,
        serviceId: serviceId(l.code),
        priceSen: l.list,
        durationMin: l.min,
        tierDiscountable: true,
      }),
    );
    plan.quote?.lines.forEach((q, i) =>
      rows.agreedWorkLine.push({
        id: seedId(`agreed-work-line:${plan.key}:q${i}`),
        agreedWorkId: awId,
        quotationLineId: seedId(`quotation-line:${plan.key}:${i}`),
        priceSen: q.priceSen,
        durationMin: 0,
        tierDiscountable: false,
      }),
    );
    // the same timeline a real visit leaves: checked in, assigned, worked, checked, ready, collected
    const manager = seedId(`login:staff:${MANAGER[plan.branch]}`);
    const ready = plus(plan.end, -30 * MINUTE);
    const event = (
      n: number,
      kind: "step" | "assign" | "qc_pass",
      byLoginId: string,
      at: Date,
      data: Record<string, unknown>,
    ) => ({
      id: seedId(`job-event:${plan.key}:${n}`),
      jobId,
      kind,
      byLoginId,
      at,
      data,
    });
    rows.jobEvent.push(
      event(0, "step", desk, plan.start, { step: "checked_in" }),
      event(1, "assign", desk, plus(plan.start, 5 * MINUTE), { detailerLoginId: detailerId }),
      event(2, "step", desk, plus(plan.start, 5 * MINUTE), { step: "in_progress" }),
      event(3, "step", detailerId, plus(ready, -20 * MINUTE), { step: "qc" }),
      event(4, "qc_pass", manager, ready, {}),
      event(5, "step", manager, ready, { step: "ready" }),
      event(6, "step", desk, plan.end, { step: "collected" }),
    );
    happenings.push({
      at: plan.start,
      kind: "job.checked_in",
      customer: c,
      branch: plan.branch,
      plan,
      targetId: jobId,
    });
    happenings.push({
      at: plus(plan.end, -30 * MINUTE),
      kind: "job.ready",
      customer: c,
      branch: plan.branch,
      plan,
      targetId: jobId,
    });
    happenings.push({ at: plan.end, kind: "job.collected", customer: c, branch: plan.branch, plan, targetId: jobId });

    const checkout = plus(plan.end, -10 * MINUTE);
    let points = 0;
    const tier = tierAt(c, plan.start);
    if (plan.spend === "auto") {
      const budget = (c.spec.spendBudget ?? 0) - c.spendUsed;
      const have = balance(c, checkout);
      const room = Math.floor((price.bill - price.deposit) / 2 / 100) * 20;
      const cost = (p: number) => Math.ceil((p / 20) * TIER_RULES[tier].mult) + 1;
      if (have >= 300 && room >= 100) {
        points = Math.min(Math.floor(have / 20) * 20, room);
        while (points >= 100 && cost(points) > budget) points -= 20;
        if (points < 100) points = 0;
        else c.spendUsed += cost(points);
      }
    } else points = plan.spend;
    spend(
      c,
      points,
      checkout,
      { key: `checkout:${plan.key}`, category: "detailing_checkout", companyId: COMPANY.detailing, branchId },
      { type: "job", id: jobId },
    );

    const paid = price.bill - points * SEN_PER_POINT;
    const balanceDue = paid - price.deposit;
    if (balanceDue < 0) throw new Error(`seed visit ${plan.key} pays less than its Deposit`);
    if (balanceDue > 0) {
      rows.payment.push({
        id: seedId(`payment:balance:${plan.key}`),
        jobId,
        companyId: COMPANY.detailing,
        branchId,
        kind: "balance",
        channel: "counter",
        method: counterMethod(),
        amountSen: balanceDue,
        status: "succeeded",
        recordedByLoginId: desk,
        paidAt: plus(plan.end, -5 * MINUTE),
        sourceKey: `seed:balance:${plan.key}`,
      });
      happenings.push({
        at: plus(plan.end, -5 * MINUTE),
        kind: "payment",
        customer: c,
        branch: plan.branch,
        amount: balanceDue,
        plan,
      });
    }

    const amount = Math.floor((paid * TIER_RULES[tier].mult) / 100);
    earn(
      c,
      {
        key: `job:${plan.key}`,
        companyId: COMPANY.detailing,
        category: "job_payment",
        amount,
        earnedAt: plan.end,
        availableAt: plus(plan.end, JOB_LOCK),
        expiresAt: addMonths(plan.end, 24),
        qualifying: true,
        jobId,
      },
      { type: "earn", category: "job_payment", at: plan.end, link: ["job", jobId] },
    );
    c.firstCollected ??= plan.end;

    if (plan.services.some((s) => SERVICES[s].care) || plan.services.includes("premium_car_wash")) {
      const coated = plan.services.some((s) => SERVICES[s].care);
      const existing = rows.careReminder.find((r) => r.vehicleId === plan.vehicle.id);
      const due = dayOf(addMonths(plan.end, 3));
      if (coated && !existing) rows.careReminder.push({ vehicleId: plan.vehicle.id, dueOn: due });
      else if (existing) {
        existing.dueOn = due;
        existing.lastSentAt = null;
      }
    }
    if (plan.warranty) {
      const startsOn = dayOf(plan.end);
      rows.warranty.push({
        id: seedId(`warranty:${plan.key}`),
        vehicleId: plan.vehicle.id,
        jobId,
        product: plan.warranty.product,
        coverage: plan.warranty.coverage,
        startsOn,
        endsOn: dayOf(addMonths(plan.end, 60)),
      });
    }
  }

  function addQuotation(plan: VisitPlan) {
    const q = plan.quote!;
    const requestId = seedId(`quotation-request:${plan.key}`);
    const quotationId = seedId(`quotation:${plan.key}`);
    rows.quotationRequest.push({
      id: requestId,
      branchId: BRANCHES[plan.branch].id,
      customerId: plan.customer.id,
      vehicleId: plan.vehicle.id,
      coverage: q.coverage,
      serviceId: serviceId(q.lines[0]!.service),
      status: "closed",
      // asked the day before it was quoted, on the Demo Clock like the rest of the story
      createdAt: plus(q.issuedAt, -DAY),
    });
    rows.quotation.push({
      id: quotationId,
      requestId,
      revision: 1,
      issuedByLoginId: q.issuedBy,
      totalSen: q.lines.reduce((s, l) => s + l.priceSen, 0),
      daysNeeded: q.daysNeeded,
      expiresAt: plus(q.issuedAt, 14 * DAY),
      status: "accepted",
    });
    q.lines.forEach((l, i) =>
      rows.quotationLine.push({
        id: seedId(`quotation-line:${plan.key}:${i}`),
        quotationId,
        description: { en: l.label, ms: l.label, "zh-CN": l.label },
        serviceId: serviceId(l.service),
        priceSen: l.priceSen,
      }),
    );
  }

  // settles what was added since the last call, in time order
  let settled = 0;
  function settle() {
    const ordered = events.slice(settled).sort((a, b) => a.at.getTime() - b.at.getTime() || a.seq - b.seq);
    settled = events.length;
    for (const e of ordered) {
      const c = e.kind === "visit" ? e.plan.customer : e.customer;
      expireDue(c, e.at);
      if (e.kind === "visit") settleVisit(e.plan);
      else if (e.kind === "migration") {
        earn(
          c,
          {
            key: `migration:${e.key}`,
            companyId: COMPANY.detailing,
            category: "data_migration",
            amount: e.amount,
            earnedAt: e.earnedAt,
            availableAt: e.at,
            expiresAt: addMonths(e.earnedAt, 24),
            qualifying: false,
          },
          { type: "adjust", category: "data_migration", at: e.at },
        );
      } else if (e.kind === "carSale") {
        earn(
          c,
          {
            key: `car:${e.carSaleId}`,
            companyId: COMPANY.automotives,
            category: "car_purchase",
            amount: Math.floor(e.netSen / 10000),
            earnedAt: e.at,
            availableAt: plus(e.at, CAR_LOCK),
            expiresAt: addMonths(e.at, 24),
            qualifying: true,
            carSaleId: e.carSaleId,
          },
          { type: "earn", category: "car_purchase", at: e.at, link: ["car_sale", e.carSaleId] },
        );
      } else {
        spend(
          c,
          e.points,
          e.at,
          { key: `reward:${e.voucherId}`, category: "reward_redemption", companyId: e.companyId },
          { type: "voucher", id: e.voucherId },
        );
      }
    }
    for (const c of customers) expireDue(c, now);
  }

  function finish() {
    const yearAgo = addMonths(now, -12);
    for (const c of customers) {
      for (const lot of c.lots) {
        const { frozen, ...row } = lot;
        row.status = frozen
          ? "frozen"
          : lot.remaining === 0
            ? "closed"
            : lot.availableAt > now
              ? "pending"
              : "available";
        rows.pointsLot.push(row);
      }
      const live = c.lots.filter((l) => !l.frozen && l.remaining > 0 && l.expiresAt > now);
      c.row.pointsBalance = live.filter((l) => l.availableAt <= now).reduce((s, l) => s + l.remaining, 0);
      c.row.pointsPending = live.filter((l) => l.availableAt > now).reduce((s, l) => s + l.remaining, 0);
      c.row.qualifyingPoints12m = c.lots
        .filter((l) => l.qualifying && l.earnedAt > yearAgo && l.earnedAt <= now)
        .reduce((s, l) => s + l.amount, 0);
      c.row.firstJobCollectedAt = c.firstCollected ?? null;
    }
    rows.pointsLot.sort((a, b) => (a.id! < b.id! ? -1 : 1));
    // whatever the scheduler would already have sent or checked by now
    for (const r of rows.careReminder) if (r.dueOn < dayOf(now) && !r.lastSentAt) r.lastSentAt = at(r.dueOn, "10:00");
    for (const lot of rows.pointsLot) lot.expiryRemindedDays = lastReminderDue(lot.expiresAt, now) ?? null;
    for (const v of rows.voucher)
      if (voucherReminderAt(v.expiresAt) <= now) v.remindedAt = voucherReminderAt(v.expiresAt);
    for (const c of rows.customer) c.tierCheckedAt = tierCheckAt(now);
    return rows;
  }

  return {
    rows,
    now,
    customers,
    happenings,
    addCustomer,
    addStaff,
    addVehicle,
    addVisit,
    reserve,
    isFree,
    findSlot,
    endFor,
    priceOf,
    tierAt,
    migrationLot: (customer: Customer, key: string, amount: number, earnedAt: Date) =>
      events.push({ at: MIGRATED_AT, seq: seq++, kind: "migration", customer, key, amount, earnedAt }),
    carSale: (customer: Customer, carSaleId: string, netSen: number, soldAt: Date, soldBy: string) =>
      events.push({ at: soldAt, seq: seq++, kind: "carSale", customer, carSaleId, netSen, soldBy }),
    reward: (customer: Customer, voucherId: string, points: number, companyId: string, when: Date) =>
      events.push({ at: when, seq: seq++, kind: "reward", customer, voucherId, points, companyId }),
    freeze: (c: Customer, lotKey: string) => {
      const lot = c.lots.find((l) => l.id === seedId(`lot:${lotKey}`));
      if (!lot) throw new Error(`no seed Lot ${lotKey}`);
      lot.frozen = true;
    },
    lotId: (key: string) => seedId(`lot:${key}`),
    // the same hash a Voucher issued by the app gets, so its QR scans at the counter
    voucherHash: (voucherId: string) => voucherTokenHash(opts.authSecret, voucherId),
    visits: () => events.flatMap((e) => (e.kind === "visit" ? [e.plan] : [])),
    settle,
    finish,
  };
}

export type Builder = ReturnType<typeof createBuilder>;

export const FRONT_DESK: Record<BranchCode, string> = { chr: "nadia", kd: "joanne", okr: "aina" };
const MANAGER: Record<BranchCode, string> = { chr: "siewling", kd: "farid", okr: "kavitha" };
export const DETAILERS: Record<BranchCode, string[]> = {
  chr: ["amir", "hafiz", "weijie", "kumar"],
  kd: ["syafiq", "ravi", "hongwei"],
  okr: ["danial", "jason", "suresh", "izzat"],
};
