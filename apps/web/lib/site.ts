import type { SITES as CONTRACT_SITES } from "@wg/contract";

// kept local so browser bundles don't pull in the contract's zod schemas
export const SITES = ["root", "club", "admin"] as const satisfies typeof CONTRACT_SITES;
export type Site = (typeof SITES)[number];

// set by proxy.ts on every page request, after removing whatever the visitor sent
export const SITE_HEADER = "x-wg-site";
