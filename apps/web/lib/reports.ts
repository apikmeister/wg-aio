import { shiftDay } from "@/lib/board";

export type DayRange = { from: string; to: string };
export type MonthRange = { from: string; to: string };

export const shiftMonth = (month: string, by: number) => {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

export const isMonth = (v: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

// the 30 days up to yesterday on the Demo Clock: finished, so exports work straight away
export const defaultDays = (today: string): DayRange => ({ from: shiftDay(today, -30), to: shiftDay(today, -1) });

export const DAY_PRESETS = [
  "today",
  "yesterday",
  "thisWeek",
  "thisMonth",
  "lastMonth",
  "last30",
  "last12Months",
] as const;
export type DayPreset = (typeof DAY_PRESETS)[number];

export const isDayPreset = (v: unknown): v is DayPreset => DAY_PRESETS.some((p) => p === v);

// the ranges people ask for most, on the Demo Clock's today; weeks start on Monday
export function presetDays(today: string): Record<DayPreset, DayRange> {
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  const firstOfMonth = `${today.slice(0, 7)}-01`;
  const lastMonth = shiftMonth(today.slice(0, 7), -1);
  return {
    today: { from: today, to: today },
    yesterday: { from: shiftDay(today, -1), to: shiftDay(today, -1) },
    thisWeek: { from: shiftDay(today, -weekday), to: today },
    thisMonth: { from: firstOfMonth, to: today },
    lastMonth: { from: `${lastMonth}-01`, to: shiftDay(firstOfMonth, -1) },
    last30: defaultDays(today),
    last12Months: { from: shiftDay(today, -365), to: shiftDay(today, -1) },
  };
}

// the 12 months up to the last finished one
export const defaultMonths = (today: string): MonthRange => {
  const to = shiftMonth(today.slice(0, 7), -1);
  return { from: shiftMonth(to, -11), to };
};

export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
