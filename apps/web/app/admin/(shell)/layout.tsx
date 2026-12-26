import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { AdminShell } from "@/components/admin/shell";
import { SiteFooter } from "@/components/site-chrome";
import { EmptyState } from "@/components/states";
import { requireMe } from "@/lib/server/backend";

export default async function AdminShellLayout({ children }: { children: ReactNode }) {
  const me = await requireMe("admin");

  // an admin session always belongs to Staff; anything else gets nothing to click
  if (!me.staff) {
    const t = await getTranslations("errors");
    return (
      <>
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
          <EmptyState title={t("forbidden")} />
        </main>
        <SiteFooter languageMenu={false} />
      </>
    );
  }

  return (
    <AdminShell
      role={me.staff.role}
      displayName={me.staff.displayName}
      footer={<SiteFooter languageMenu={false} inShell />}
    >
      {children}
    </AdminShell>
  );
}
