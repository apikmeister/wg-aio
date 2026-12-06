import type { BAY_TYPES, Translated } from "@wg/contract";
import type { z } from "zod";
import type { service } from "./db/schema/index.js";

export type BayType = (typeof BAY_TYPES)[number];

// name is jsonb, so its shape comes from the contract
export const serviceSummary = (s: typeof service.$inferSelect) => ({
  id: s.id,
  code: s.code,
  name: s.name as z.infer<typeof Translated>,
  bayType: s.bayType,
  isAddOn: s.isAddon,
});
