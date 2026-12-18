import type { ReactNode } from "react";
import { PublicPagesShell } from "@/components/public/pages-shell";
import { serverEnv } from "@/lib/server/env";

export default function PublicPagesLayout({ children }: { children: ReactNode }) {
  return <PublicPagesShell clubOrigin={serverEnv().origins.club}>{children}</PublicPagesShell>;
}
