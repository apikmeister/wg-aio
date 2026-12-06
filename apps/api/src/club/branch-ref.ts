import type { z } from "zod";
import type { BranchRef } from "@wg/contract";

// branch.name is jsonb, written as LocalText
export const branchRef = (b: { id: string; code: string; name: unknown }): z.infer<typeof BranchRef> => ({
  id: b.id,
  code: b.code,
  name: b.name as z.infer<typeof BranchRef>["name"],
});
