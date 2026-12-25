import type { SITES as CONTRACT_SITES } from "@wg/contract";

// kept local so browser bundles don't pull in the contract's zod schemas
export const SITES = ["root", "club", "admin"] as const satisfies typeof CONTRACT_SITES;
export type Site = (typeof SITES)[number];
export const isSite = (v: unknown): v is Site => SITES.some((s) => s === v);

export type SignedInSite = Exclude<Site, "root">;
export const isSignedInSite = (v: unknown): v is SignedInSite => v === "club" || v === "admin";

export const AUTH_ROUTES = {
  club: { me: "/api/club/auth/me", signOut: "/api/club/auth/sign-out" },
  admin: { me: "/api/admin/auth/me", signOut: "/api/admin/auth/sign-out" },
} as const satisfies Record<SignedInSite, { me: string; signOut: string }>;

// set by proxy.ts on every page request, after removing whatever the visitor sent
export const SITE_HEADER = "x-wg-site";
// the path and query the visitor asked for, before the rewrite, so sign-in can bring them back
export const PATH_HEADER = "x-wg-path";
// set by proxy.ts when a Demo Mode visitor has no access yet, so the page is the bare gate
export const GATE_HEADER = "x-wg-gate";
// set instead of "1" when the access check couldn't reach the backend
export const GATE_UNREACHABLE = "unreachable";
