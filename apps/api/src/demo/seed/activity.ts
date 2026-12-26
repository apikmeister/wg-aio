import { reminderAt } from "../../club/schedule.js";
import { dayOnly } from "../../club/messages.js";
import { render } from "../../messages/templates.js";
import { DAY, MINUTE, MYT_OFFSET } from "../../time.js";
import type { Builder, Customer, Happening } from "./builder.js";
import { DETAILERS, FRONT_DESK } from "./builder.js";
import { BRANCHES, hoursOn } from "./catalogue.js";
import type { BranchCode } from "./catalogue.js";
import type { Language } from "./people.js";
import { STAFF, staffId } from "./people.js";
import type { Rows } from "./rows.js";
import type { addStory } from "./story.js";
import { addDays, at, dayOf, plus, rng, seedId } from "./util.js";

const INBOX_DAYS = 5;
const AUDIT_DAYS = 7;
export const INBOX_TARGET = 80;
export const AUDIT_TARGET = 900;

// seed-only wording; the real templates arrive with the flows that send them
const TEXT = {
  confirmation: {
    en: "Booking {code} confirmed: {car} at {branch}, {when}. Show your QR code at the counter.",
    ms: "Tempahan {code} disahkan: {car} di {branch}, {when}. Tunjukkan kod QR anda di kaunter.",
    "zh-CN": "预约 {code} 已确认：{car}，{branch}，{when}。请在柜台出示二维码。",
  },
  reminder: {
    en: "Reminder: {car} is booked at {branch} tomorrow, {when}. See you then.",
    ms: "Peringatan: {car} ditempah di {branch} esok, {when}. Jumpa nanti.",
    "zh-CN": "提醒：{car} 已预约明天 {when} 于 {branch}。到时见。",
  },
  ready: {
    en: "Your {car} is ready for collection at {branch}.",
    ms: "{car} anda sedia untuk diambil di {branch}.",
    "zh-CN": "您的 {car} 已可在 {branch} 取车。",
  },
  otp: {
    en: "Your Wheelersgate code is {code}. It expires in 5 minutes. Never share it with anyone.",
    ms: "Kod Wheelersgate anda ialah {code}. Sah selama 5 minit. Jangan kongsi dengan sesiapa.",
    "zh-CN": "您的 Wheelersgate 验证码是 {code}，5 分钟内有效。请勿告诉任何人。",
  },
} satisfies Record<string, Record<Language, string>>;

const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? "");
const clock = (d: Date) => new Date(d.getTime() + MYT_OFFSET).toISOString().slice(11, 16);
const shortDay = (d: Date) =>
  new Date(d.getTime() + MYT_OFFSET).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

const BELL_DAYS = 30;

// the bell for Members who have signed in: the last month's confirmations and cars ready, read but for the last day
function addBell(b: Builder, rows: Rows, story: ReturnType<typeof addStory>) {
  const now = b.now;
  const from = plus(now, -BELL_DAYS * DAY);
  const branchName = new Map(rows.branch.map((x) => [x.id, x.name]));
  const bookingById = new Map(rows.booking.map((x) => [x.id, x]));
  const jobCode = new Map(rows.job.map((x) => [x.id, x.code]));
  type Bell = Omit<Rows["notification"][number], "id">;
  const bell: Bell[] = [];
  const ring = (c: Customer, event: string, at: Date, params: Record<string, unknown>) =>
    bell.push({
      customerId: c.id,
      event,
      params,
      createdAt: at,
      readAt: at > plus(now, -DAY) ? null : plus(at, 30 * MINUTE),
    });
  for (const h of b.happenings) {
    if (!h.customer.loginId || !h.plan || !h.targetId || h.at < from || h.at > now) continue;
    if (h.kind === "booking.created") {
      const booked = bookingById.get(h.targetId);
      if (!booked) continue;
      ring(h.customer, "booking.confirmed", h.at, {
        bookingId: h.targetId,
        code: booked.code,
        branch: branchName.get(BRANCHES[h.plan.branch].id),
        start: h.plan.start.toISOString(),
        readyAt: h.plan.end.toISOString(),
      });
    }
    if (h.kind === "job.ready")
      ring(h.customer, "job.ready", h.at, { jobId: h.targetId, code: jobCode.get(h.targetId) });
  }
  const rajeshLot = rows.pointsLot.find((l) => l.customerId === story.rajesh.id && l.amount === 400)!;
  ring(story.rajesh, "points.expiring", reminderAt(rajeshLot.expiresAt, 30), {
    points: 400,
    expiresAt: rajeshLot.expiresAt.toISOString(),
    daysBefore: 30,
  });
  bell.sort((x, y) => x.createdAt!.getTime() - y.createdAt!.getTime() || (x.customerId < y.customerId ? -1 : 1));
  bell.forEach((n, i) => rows.notification.push({ ...n, id: seedId(`bell:${i}`) }));
}

// the last few days' Dev Inbox, audit log and the waiting Adjustment Request
export function addActivity(b: Builder, rows: Rows, story: ReturnType<typeof addStory>) {
  const now = b.now;
  const inboxFrom = plus(now, -INBOX_DAYS * DAY);
  const auditFrom = plus(now, -AUDIT_DAYS * DAY);
  const r = rng("activity");

  type Message = Omit<Rows["devInboxMessage"][number], "id">;
  const inbox: Message[] = [];
  const say = (c: Customer, event: string, kind: keyof typeof TEXT, sentAt: Date, values: Record<string, string>) =>
    inbox.push({
      channel: kind === "otp" ? "sms" : "whatsapp",
      toCustomerId: c.id,
      toLoginId: c.loginId,
      toAddress: c.spec.phone,
      language: c.spec.language,
      event,
      body: fill(TEXT[kind][c.spec.language], values),
      sentAt,
    });
  const about = (h: Happening) => ({
    car: h.plan!.vehicle.plate ? `${h.plan!.vehicle.label} (${h.plan!.vehicle.plate})` : h.plan!.vehicle.label,
    branch: BRANCHES[h.plan!.branch].name,
    when: `${shortDay(h.plan!.start)} ${clock(h.plan!.start)}`,
  });
  const bookingCode = new Map(rows.booking.map((x) => [x.id, x.code]));
  for (const h of b.happenings) {
    if (!h.plan || h.at < inboxFrom || h.at > now) continue;
    if (h.kind === "booking.created") {
      say(h.customer, "booking.confirmed", "confirmation", h.at, {
        ...about(h),
        code: bookingCode.get(h.targetId!) ?? "",
      });
    }
    if (h.kind === "job.ready") say(h.customer, "job.ready", "ready", h.at, about(h));
  }
  // the 18:00 reminder the day before, for anything booked up to today
  for (const plan of b.visits()) {
    if (plan.source === "walkin") continue;
    const sentAt = at(addDays(dayOf(plan.start), -1), "18:00");
    if (sentAt < inboxFrom || sentAt > now || plan.bookedAt > sentAt) continue;
    say(plan.customer, "booking.reminder", "reminder", sentAt, {
      car: plan.vehicle.label,
      branch: BRANCHES[plan.branch].name,
      when: clock(plan.start),
    });
  }
  // the 30-day reminder the scheduler sent, worded as it words them
  const rajeshLot = rows.pointsLot.find((l) => l.customerId === story.rajesh.id && l.amount === 400)!;
  inbox.push({
    channel: "whatsapp",
    toCustomerId: story.rajesh.id,
    toLoginId: story.rajesh.loginId,
    toAddress: story.rajesh.spec.phone,
    language: story.rajesh.spec.language,
    event: "points.expiring",
    body: render("pointsExpiring", story.rajesh.spec.language, { points: "400", date: dayOnly(rajeshLot.expiresAt) }),
    sentAt: reminderAt(rajeshLot.expiresAt, 30),
  });
  // keep the inbox near its usual size, never dropping a persona's messages
  const minOtps = 8;
  while (inbox.length > INBOX_TARGET - minOtps) {
    const spare = inbox.filter((m) => b.customers.find((c) => c.id === m.toCustomerId)!.spec.key.startsWith("bg:"));
    inbox.splice(inbox.indexOf(r.pick(spare)), 1);
  }
  // a few Member sign-ins
  const signedIn = b.customers.filter((c) => c.loginId && c.spec.key.startsWith("bg:"));
  const otps = Math.max(0, INBOX_TARGET - inbox.length);
  for (let i = 0; i < otps; i++) {
    const c = r.pick(signedIn);
    const sentAt = plus(inboxFrom, r.int(10 * 60, INBOX_DAYS * 24 * 60 - 60) * MINUTE);
    say(c, "auth.otp", "otp", sentAt, { code: String(r.int(100000, 999999)) });
  }
  inbox.sort((x, y) => x.sentAt.getTime() - y.sentAt.getTime() || (x.toAddress < y.toAddress ? -1 : 1));
  inbox.forEach((m, i) => rows.devInboxMessage.push({ ...m, id: seedId(`inbox:${i}`) }));
  addBell(b, rows, story);

  const lastCheras = rows.job
    .filter((j) => j.branchId === BRANCHES.chr.id && j.collectedAt! < now)
    .filter((j) => b.customers.find((c) => c.id === j.customerId)!.spec.key.startsWith("bg:"))
    .sort((x, y) => y.collectedAt!.getTime() - x.collectedAt!.getTime())[0]!;
  const requested = at(dayOf(plus(now, -DAY)), "17:20");
  rows.adjustmentRequest.push({
    id: seedId("adjustment:missed-panel"),
    customerId: lastCheras.customerId,
    points: 800,
    category: "compensation",
    qualifying: false,
    reason: "Car came back with the rear left door panel missed. Customer had to return.",
    requestedByLoginId: staffId("siewling"),
    status: "pending",
    createdAt: requested,
    updatedAt: requested,
  });

  type Entry = Omit<Rows["auditLog"][number], "id" | "realAt" | "demoAt"> & { at: Date };
  const log: Entry[] = [];
  const branchOf = (h: Happening) => (h.branch ? BRANCHES[h.branch].id : null);
  const desk = (branch: BranchCode) => staffId(FRONT_DESK[branch]);
  for (const h of b.happenings) {
    if (h.at < auditFrom || h.at > now) continue;
    const base = { customerId: h.customer.id, branchId: branchOf(h) };
    const plan = h.plan;
    switch (h.kind) {
      case "booking.created":
        log.push({
          ...base,
          at: h.at,
          action: "booking.create",
          actorLoginId: plan!.source === "online" ? h.customer.loginId : desk(plan!.branch),
          targetType: "booking",
          targetId: h.targetId!,
          after: { start: plan!.start.toISOString(), bay: plan!.bay },
        });
        break;
      case "job.checked_in":
        log.push({
          ...base,
          at: h.at,
          action: "job.checkin",
          actorLoginId: desk(plan!.branch),
          targetType: "job",
          targetId: h.targetId!,
        });
        break;
      case "job.ready":
        log.push({
          ...base,
          at: h.at,
          action: "job.advance",
          actorLoginId: staffId(plan!.detailer ?? DETAILERS[plan!.branch][0]!),
          targetType: "job",
          targetId: h.targetId!,
          after: { to: "ready" },
        });
        break;
      case "job.collected":
        log.push({
          ...base,
          at: h.at,
          action: "job.collect",
          actorLoginId: desk(plan!.branch),
          targetType: "job",
          targetId: h.targetId!,
        });
        break;
      case "payment":
        log.push({
          ...base,
          at: h.at,
          action: "payment.create",
          actorLoginId: plan!.source === "online" && h.at <= plan!.bookedAt ? h.customer.loginId : desk(plan!.branch),
          after: { amountSen: h.amount },
        });
        break;
      case "points.earn":
      case "points.spend":
      case "points.expire":
        log.push({
          ...base,
          at: h.at,
          action: h.kind,
          actorLoginId: null,
          targetType: "points_lot",
          targetId: h.kind === "points.spend" ? null : h.targetId!,
          after: { points: h.amount },
        });
        break;
    }
  }
  // each Branch's staff sign in when the doors open
  for (let day = dayOf(auditFrom); day <= dayOf(now); day = addDays(day, 1)) {
    for (const p of STAFF) {
      const hours = p.branch ? hoursOn(p.branch, day) : { open: at(day, "09:30") };
      if (!hours) continue;
      const t = plus(hours.open, -r.int(5, 25) * MINUTE);
      if (t < auditFrom || t > now) continue;
      log.push({
        at: t,
        action: "auth.sign_in",
        actorLoginId: staffId(p.key),
        branchId: p.branch ? BRANCHES[p.branch].id : null,
        after: { site: "admin" },
      });
    }
  }
  log.push({
    at: requested,
    action: "points.adjustment_request",
    actorLoginId: staffId("siewling"),
    branchId: BRANCHES.chr.id,
    customerId: lastCheras.customerId,
    targetType: "adjustment_request",
    targetId: seedId("adjustment:missed-panel"),
    after: { points: 800, category: "compensation" },
  });
  // the Front Desk opening Customer records fills the rest
  const looked = rows.job.filter((j) => j.collectedAt! >= auditFrom && j.collectedAt! <= now);
  const views = Math.max(0, AUDIT_TARGET - log.length);
  for (let i = 0; i < views; i++) {
    const j = r.pick(looked);
    const branch = (Object.keys(BRANCHES) as BranchCode[]).find((k) => BRANCHES[k].id === j.branchId)!;
    log.push({
      at: new Date(Math.max(auditFrom.getTime(), j.collectedAt!.getTime() - r.int(30, 600) * MINUTE)),
      action: "customer.view",
      actorLoginId: desk(branch),
      branchId: j.branchId,
      customerId: j.customerId,
      targetType: "customer",
      targetId: j.customerId,
    });
  }
  log.sort((x, y) => x.at.getTime() - y.at.getTime() || (x.action < y.action ? -1 : x.action > y.action ? 1 : 0));
  for (const { at: when, ...e } of log) rows.auditLog.push({ ...e, demoAt: when, realAt: when });
}
