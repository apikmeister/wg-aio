"use client";

import Link from "next/link";
import { buttonVariants } from "@heroui/react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@/components/states";
import { formatPhone } from "@/lib/phone";
import { StaffLoadState } from "./problems";
import { useBranches, useStaff } from "./queries";
import { RoleLine, StatusChip } from "./widgets";

export function StaffList() {
  const t = useTranslations("staff");
  const staff = useStaff();
  const branches = useBranches();

  const ready = staff.isSuccess && branches.isSuccess;
  const canInvite = ready && staff.data.assignableRoles.length > 0;
  const invite = canInvite && (
    <Link href="/staff/invite" className={buttonVariants({ variant: "primary", size: "sm" })}>
      {t("invite")}
    </Link>
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="wg-display text-2xl font-bold">{t("listTitle")}</h1>
          <p className="max-w-prose text-sm text-muted">{t("listLead")}</p>
        </div>
        {ready && staff.data.staff.length > 0 && invite}
      </div>

      {!ready ? (
        <StaffLoadState queries={[staff, branches]} />
      ) : staff.data.staff.length === 0 ? (
        <EmptyState title={t("emptyTitle")} body={t("emptyBody")} action={invite || undefined} />
      ) : (
        <ul aria-label={t("listTitle")} className="flex flex-col gap-2">
          {staff.data.staff.map((m) => (
            <li
              key={m.id}
              className="relative flex min-w-0 flex-col gap-1 rounded-[var(--radius)] border border-border bg-surface p-4 sm:flex-row sm:items-center sm:gap-4"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <Link
                  href={`/staff/${m.id}`}
                  className="truncate font-semibold after:absolute after:inset-0 hover:underline"
                >
                  {m.displayName}
                </Link>
                <span className="text-sm text-muted">
                  <RoleLine member={m} branches={branches.data.branches} />
                </span>
              </div>
              <div className="flex min-w-0 flex-col gap-0.5 text-sm text-muted sm:items-end">
                {m.email && <span className="break-all">{m.email}</span>}
                {m.phone && <span className="tabular-nums">{formatPhone(m.phone)}</span>}
              </div>
              {m.status === "invited" && <StatusChip status={m.status} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
