import type { Json } from "@/lib/club";

export const PROFILE_KEY = ["admin", "profile"] as const;

export type StaffProfile = Json<"/api/admin/profile", "get">;
export type LoginSession = StaffProfile["sessions"][number];
export type LoginMe = StaffProfile["me"];
