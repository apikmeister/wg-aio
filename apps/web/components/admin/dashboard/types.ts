import type { paths } from "@wg/contract/client";

export type Dashboard = paths["/api/admin/dashboard"]["get"]["responses"]["200"]["content"]["application/json"];
export type Branch = Dashboard["branches"][number];
export type Takings = Dashboard["today"]["noBranch"]["takings"];

// what every block reads: the payload, and which Branches the switch leaves showing
export type DashboardView = {
  data: Dashboard;
  branches: Branch[];
  isAllBranches: boolean;
  branchName: (branchId: string) => string;
  pickBranches: <T extends { branchId: string }>(rows: T[]) => T[];
};

export type ViewProps = { view: DashboardView };
