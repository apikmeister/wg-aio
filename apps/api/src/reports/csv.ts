import type { z } from "zod";
import type { CrossCompanyReport, NoShowsReport, PaymentsReport, PointsMonthlyReport } from "@wg/contract";

type Cell = string | number;

// sen as RM with two decimals, worked in whole numbers
export const rm = (sen: number) => {
  const abs = Math.abs(sen);
  return `${sen < 0 ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
};

// text is quoted when it must be, and kept from being read as a spreadsheet formula
function cell(value: Cell) {
  if (typeof value === "number") return String(value);
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export const toCsv = (header: string[], rows: Cell[][]) =>
  [header, ...rows].map((r) => `${r.map(cell).join(",")}\r\n`).join("");

const money = (m: z.infer<typeof PaymentsReport>["totals"]) =>
  [m.paidSen, m.refundedSen, m.netSen, m.voidedSen, m.replacementSen].map(rm);

export function paymentsCsv(r: z.infer<typeof PaymentsReport>) {
  const rows = r.branches.flatMap((b) => b.methods.map((m) => [b.branch.name.en, m.method, ...money(m)]));
  for (const m of r.noBranch?.methods ?? []) rows.push(["No Branch", m.method, ...money(m)]);
  return {
    rows: rows.length,
    csv: toCsv(["branch", "method", "paid_rm", "refunded_rm", "net_rm", "voided_rm", "replacement_rm"], rows),
  };
}

export function noShowsCsv(r: z.infer<typeof NoShowsReport>) {
  const rows = r.branches.map((b) => [b.branch.name.en, b.noShows, rm(b.depositsKeptSen), rm(b.depositsRefundedSen)]);
  return { rows: rows.length, csv: toCsv(["branch", "no_shows", "deposits_kept_rm", "deposits_refunded_rm"], rows) };
}

export function crossCompanyCsv(r: z.infer<typeof CrossCompanyReport>) {
  const rows = r.flows.map((f) => [f.from.code, f.to.code, f.points, rm(f.sen)]);
  return { rows: rows.length, csv: toCsv(["from", "to", "points", "value_rm"], rows) };
}

export function pointsMonthlyCsv(r: z.infer<typeof PointsMonthlyReport>) {
  const rows = r.months.map((m) => [m.month, m.issued, m.spent, m.expired, m.clawedBack]);
  return { rows: rows.length, csv: toCsv(["month", "issued", "spent", "expired", "clawed_back"], rows) };
}
