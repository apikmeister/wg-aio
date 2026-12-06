import { notFound } from "next/navigation";
import { PlaceholderScreen } from "@/components/admin/placeholder";
import { labelForPath } from "@/lib/nav";

// only the sidebar's own pages, so a stray address still 404s
export default async function SidebarScreen({ params }: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await params;
  const label = labelForPath(`/${slug.join("/")}`);
  if (!label) notFound();
  return <PlaceholderScreen label={label} />;
}
