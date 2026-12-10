import type { BAY_TYPES, SERVICE_GROUPS, Translated } from "@wg/contract";
import type { z } from "zod";
import type { service } from "./db/schema/index.js";

export type BayType = (typeof BAY_TYPES)[number];
type ServiceGroup = (typeof SERVICE_GROUPS)[number];

const GLASS_LIGHTS = new Set(["headlight_restoration", "glass_watermark"]);
// the seed counts these as interior Jobs too
export const INTERIOR_SERVICES = [
  "leather_cleaning",
  "fabric_cleaning",
  "dashboard_trim_carpet",
  "sanitising",
] as const;
const INTERIOR = new Set<string>(INTERIOR_SERVICES);

// the Bay a Service needs says most of it; the rest go by their code
export function serviceGroup(s: typeof service.$inferSelect): ServiceGroup {
  if (s.isWash || s.bayType === "wash") return "wash";
  if (s.bayType === "film") return "film";
  if (s.family === "polish" || s.startsCareReminder) return "polish_coating";
  if (GLASS_LIGHTS.has(s.code)) return "glass_lights";
  if (INTERIOR.has(s.code)) return "interior";
  return "other";
}

// name is jsonb, so its shape comes from the contract
export const serviceSummary = (s: typeof service.$inferSelect) => ({
  id: s.id,
  code: s.code,
  name: s.name as z.infer<typeof Translated>,
  bayType: s.bayType,
  isAddOn: s.isAddon,
});
