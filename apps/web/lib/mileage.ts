const PLAIN = /^\d+$/;
const GROUPED = /^\d{1,3}([,\s]\d{3})+$/;

// whole kilometres off the odometer, with or without 48,210's comma; null for anything else
export function toWholeKm(typed: string): number | null {
  const km = typed.trim();
  return PLAIN.test(km) || GROUPED.test(km) ? Number(km.replace(/[,\s]/g, "")) : null;
}
