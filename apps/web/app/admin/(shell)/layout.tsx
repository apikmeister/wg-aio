import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { AdminShell } from "@/components/admin/shell";
import { EmptyState } from "@/components/states";
import { requireMe } from "@/lib/server/backend";
import { serverEnv } from "@/lib/server/env";

export default async function AdminShellLayout({ children }: { children: ReactNode }) {
  const me = await requireMe("admin");
  const env = serverEnv();

  // an admin session always belongs to Staff; anything else gets nothing to click
  if (!me.staff) {
    const t = await getTranslations("errors");
    return (
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <EmptyState title={t("forbidden")} />
      </main>
    );
  }

  return (
    <AdminShell
      role={me.staff.role}
      displayName={me.staff.displayName}
      demoMode={env.demoMode}
      rootOrigin={env.origins.root}
    >
      {children}
    </AdminShell>
  );
}
