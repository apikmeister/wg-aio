import type { paths } from "@wg/contract/client";

export type Dashboard = paths["/api/admin/dashboard"]["get"]["responses"]["200"]["content"]["application/json"];
export type DashboardDay = Dashboard["today"];
export type Takings = DashboardDay["noBranch"]["takings"];
