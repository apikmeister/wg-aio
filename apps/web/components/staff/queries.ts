import { useQuery } from "@tanstack/react-query";
import { useLocale } from "next-intl";
import { api, dataOrThrow } from "@/lib/api/browser";
import { BRANCHES_KEY } from "@/lib/board";
import type { Locale } from "@/lib/prefs";

export const STAFF_KEY = ["admin", "staff"] as const;

// everyone the server lets this actor manage, and the roles they may give
export function useStaff() {
  return useQuery({
    queryKey: STAFF_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/admin/staff")),
  });
}

export function useStaffMember(id: string) {
  return useQuery({
    queryKey: [...STAFF_KEY, id],
    queryFn: () => dataOrThrow(api.GET("/api/admin/staff/{id}", { params: { path: { id } } })),
  });
}

export function useBranches() {
  return useQuery({
    queryKey: BRANCHES_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/admin/branches")),
  });
}

export type StaffMember = NonNullable<ReturnType<typeof useStaff>["data"]>["staff"][number];
export type AssignableRole = NonNullable<ReturnType<typeof useStaff>["data"]>["assignableRoles"][number];
export type Role = StaffMember["role"];
export type Branch = NonNullable<ReturnType<typeof useBranches>["data"]>["branches"][number];

export function useBranchName() {
  const locale = useLocale() as Locale;
  return (branch: Branch) => branch.name[locale] ?? branch.name.en;
}
