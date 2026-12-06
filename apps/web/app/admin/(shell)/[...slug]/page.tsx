import { notFound } from "next/navigation";
import { PlaceholderScreen } from "@/components/admin/placeholder";
import { labelForPath } from "@/lib/nav";
import { requireMe } from "@/lib/server/backend";

// only the sidebar's own pages, so a stray address still 404s
export default async function SidebarScreen({ params }: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await params;
  const me = await requireMe("admin");
  const label = me.staff && labelForPath(`/${slug.join("/")}`, me.staff.role);
  if (!label) notFound();
  return <PlaceholderScreen label={label} />;
}
