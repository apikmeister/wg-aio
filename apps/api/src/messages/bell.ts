import type { Language, NOTIFICATION_TARGETS, Tier } from "@wg/contract";
import { TIER_NAMES } from "../club/tiers.js";
import { ringgit } from "../jobs/messages.js";
import { inLanguage } from "./customer.js";

type Params = Record<string, unknown>;
type Lines = Record<Language, string>;
type Target = { type: (typeof NOTIFICATION_TARGETS)[number]; id: string | null };

// a message about a car names the car; its code only stands in when the car isn't known
const CAR_LINES: Record<string, Lines> = {
  "booking.confirmed": {
    en: "Your {car} is booked in for {start} at {branch}.",
    ms: "{car} anda telah ditempah untuk {start} di {branch}.",
    "zh-CN": "您的 {car} 已预约：{start}，{branch}。",
  },
  "booking.moved": {
    en: "The Booking for your {car} on {start} has moved to Bay {bay}. The time stays the same.",
    ms: "Tempahan {car} anda pada {start} dipindahkan ke Bay {bay}. Masanya kekal sama.",
    "zh-CN": "您的 {car} 在 {start} 的预约已改到 {bay} 号工位，时间不变。",
  },
  "booking.delay": {
    en: "The Booking for your {car} on {start} may start late.",
    ms: "Tempahan {car} anda pada {start} mungkin bermula lewat.",
    "zh-CN": "您的 {car} 在 {start} 的预约可能会延迟开始。",
  },
  "walk_in.your_turn": {
    en: "It's your turn at {branch}. Please bring your {car} to Bay {bay}.",
    ms: "Giliran anda di {branch}. Sila bawa {car} anda ke Bay {bay}.",
    "zh-CN": "轮到您了！请将您的 {car} 开到 {branch} 的 {bay} 号工位。",
  },
  "agreed_work.changed": {
    en: "The work on your {car} has changed: the new total is {total}, down from {booked}.",
    ms: "Kerja untuk {car} anda telah berubah: jumlah baharu ialah {total}, turun daripada {booked}.",
    "zh-CN": "您的 {car} 的工作已更改：新总额为 {total}，原为 {booked}。",
  },
  "agreed_work.approve": {
    en: "The work on your {car} needs your approval: the new total is {total}, up from {booked}.",
    ms: "Kerja untuk {car} anda memerlukan kelulusan anda: jumlah baharu ialah {total}, naik daripada {booked}.",
    "zh-CN": "您的 {car} 的工作需要您确认：新总额为 {total}，原为 {booked}。",
  },
  "job.ready": {
    en: "Your {car} is ready to collect at {branch}.",
    ms: "{car} anda sedia untuk diambil di {branch}.",
    "zh-CN": "您的 {car} 已完成，可到 {branch} 取车。",
  },
  "care_reminder.due": {
    en: "It's time for a coating care wash for your {car}.",
    ms: "Sudah tiba masa cucian penjagaan salutan untuk {car} anda.",
    "zh-CN": "您的 {car} 该做镀膜养护洗车了。",
  },
};

const BELL: Record<string, Lines> = {
  "booking.confirmed": {
    en: "Booking {code} is confirmed for {start} at {branch}.",
    ms: "Tempahan {code} disahkan untuk {start} di {branch}.",
    "zh-CN": "预约 {code} 已确认：{start}，{branch}。",
  },
  "booking.moved": {
    en: "Booking {code} on {start} has moved to Bay {bay}. The time stays the same.",
    ms: "Tempahan {code} pada {start} dipindahkan ke Bay {bay}. Masanya kekal sama.",
    "zh-CN": "预约 {code}（{start}）已改到 {bay} 号工位，时间不变。",
  },
  "booking.delay": {
    en: "Booking {code} on {start} may start late.",
    ms: "Tempahan {code} pada {start} mungkin bermula lewat.",
    "zh-CN": "预约 {code}（{start}）可能会延迟开始。",
  },
  "walk_in.your_turn": {
    en: "It's your turn at {branch}. Please bring your car to Bay {bay}.",
    ms: "Giliran anda di {branch}. Sila bawa kereta anda ke Bay {bay}.",
    "zh-CN": "轮到您了！请将车辆开到 {branch} 的 {bay} 号工位。",
  },
  "agreed_work.changed": {
    en: "The work on job {code} has changed: the new total is {total}, down from {booked}.",
    ms: "Kerja {code} telah berubah: jumlah baharu ialah {total}, turun daripada {booked}.",
    "zh-CN": "工单 {code} 的工作已更改：新总额为 {total}，原为 {booked}。",
  },
  "agreed_work.approve": {
    en: "Job {code} needs your approval: the new total is {total}, up from {booked}.",
    ms: "Kerja {code} memerlukan kelulusan anda: jumlah baharu ialah {total}, naik daripada {booked}.",
    "zh-CN": "工单 {code} 需要您确认：新总额为 {total}，原为 {booked}。",
  },
  "job.ready": {
    en: "Job {code} is ready for collection.",
    ms: "Kerja {code} sedia untuk diambil.",
    "zh-CN": "工单 {code} 已完成，可以取车。",
  },
  "points.earned": {
    en: "You earned {points} Points, available from {date}.",
    ms: "Anda memperoleh {points} Mata, boleh digunakan mulai {date}.",
    "zh-CN": "您获得 {points} 积分，可于 {date} 起使用。",
  },
  "points.claimed": {
    en: "Welcome to WG Club! The {points} Points from your past visits are now yours.",
    ms: "Selamat datang ke WG Club! {points} Mata daripada lawatan lepas anda kini milik anda.",
    "zh-CN": "欢迎加入 WG Club！您以往到店累积的 {points} 积分现已归您所有。",
  },
  "points.expiring": {
    en: "{points} of your Points expire on {date}.",
    ms: "{points} Mata anda akan luput pada {date}.",
    "zh-CN": "您有 {points} 积分将于 {date} 到期。",
  },
  "tier.change": {
    en: "Your WG Club Tier is now {tier}.",
    ms: "Tahap WG Club anda kini {tier}.",
    "zh-CN": "您的 WG Club 等级现为 {tier}。",
  },
  "voucher.expiring": {
    en: "One of your Vouchers expires on {date}. Use it before then.",
    ms: "Salah satu Baucar anda akan luput pada {date}. Gunakannya sebelum itu.",
    "zh-CN": "您有一张优惠券将于 {date} 到期，请在此之前使用。",
  },
  "care_reminder.due": {
    en: "It's time for your car's coating care wash.",
    ms: "Sudah tiba masa cucian penjagaan salutan kereta anda.",
    "zh-CN": "您的爱车该做镀膜养护洗车了。",
  },
};

const UNKNOWN: Lines = { en: "You have a new update.", ms: "Anda ada kemas kini baharu.", "zh-CN": "您有一条新消息。" };

const INTL: Record<Language, string> = { en: "en-GB", ms: "ms-MY", "zh-CN": "zh-CN" };

// dates read as they do in the rest of WG Club: "Sun, 20 Dec 2026", with the time after it
const date = (at: Date, language: Language, time = false) =>
  new Intl.DateTimeFormat(INTL[language], {
    timeZone: "Asia/Kuala_Lumpur",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(time ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : {}),
  }).format(at);

const text = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const when = (v: unknown, as: (d: Date) => string) => (typeof v === "string" ? as(new Date(v)) : "");
const sen = (v: unknown) => (typeof v === "number" ? ringgit(v) : "");
const id = (v: unknown) => (typeof v === "string" ? v : null);

// the car a message is about, and the Branch it's at
export type BellCar = { name: string; branch?: unknown };

function values(p: Params, language: Language, car: BellCar | undefined): Record<string, string> {
  const branch = p.branch ?? car?.branch;
  return {
    code: text(p.code),
    car: car?.name ?? "",
    bay: text(p.bay),
    branch: branch && typeof branch === "object" ? inLanguage(branch, language) : "",
    start: when(p.start, (d) => date(d, language, true)),
    // a Lot's availability carries its time; an expiry is a whole day
    date: p.availableAt
      ? when(p.availableAt, (d) => date(d, language, true))
      : when(p.expiresAt, (d) => date(d, language)),
    points: typeof p.points === "number" ? p.points.toLocaleString("en-US") : "",
    total: sen(p.totalSen),
    booked: sen(p.bookedTotalSen),
    tier: typeof p.to === "string" ? (TIER_NAMES[p.to as Tier] ?? "") : "",
  };
}

// the bell's line, written in the reader's language from what was saved with the message
export function bellText(event: string, params: Params, language: Language, car?: BellCar) {
  const line = ((car?.name ? CAR_LINES[event] : undefined) ?? BELL[event] ?? UNKNOWN)[language];
  const v = values(params, language, car);
  return line.replace(/\{(\w+)\}/g, (_, key: string) => v[key] ?? "");
}

export function bellTarget(event: string, p: Params): Target | null {
  if (id(p.bookingId)) return { type: "booking", id: id(p.bookingId) };
  if (id(p.jobId)) return { type: "job", id: id(p.jobId) };
  if (id(p.voucherId)) return { type: "voucher", id: id(p.voucherId) };
  if (id(p.vehicleId)) return { type: "vehicle", id: id(p.vehicleId) };
  if (event.startsWith("points.")) return { type: "points", id: null };
  if (event === "tier.change") return { type: "tier", id: null };
  return null;
}
