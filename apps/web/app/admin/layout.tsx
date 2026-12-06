import type { ReactNode } from "react";
import type { Metadata } from "next";

export const metadata: Metadata = {
  manifest: "/assets/admin.webmanifest",
  appleWebApp: { capable: true, title: "WG Admin", statusBarStyle: "black" },
};

export default function AdminLayout({ children }: { children: ReactNode }) {
  return children;
}
