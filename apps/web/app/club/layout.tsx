import type { ReactNode } from "react";
import type { Metadata } from "next";

export const metadata: Metadata = {
  manifest: "/assets/club.webmanifest",
  appleWebApp: { capable: true, title: "WG Club", statusBarStyle: "default" },
};

export default function ClubLayout({ children }: { children: ReactNode }) {
  return children;
}
