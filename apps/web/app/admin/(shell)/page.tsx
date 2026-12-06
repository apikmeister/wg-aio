import { redirect } from "next/navigation";
import { PlaceholderScreen } from "@/components/admin/placeholder";
import { homeFor } from "@/lib/nav";
import { requireMe } from "@/lib/server/backend";

// the Owner's home is the Dashboard; everyone else starts on their first sidebar item
export default async function AdminHome() {
  const me = await requireMe("admin");
  const home = me.staff ? homeFor(me.staff.role) : "/";
  if (home !== "/") redirect(home);
  return <PlaceholderScreen label="dashboard" />;
}
