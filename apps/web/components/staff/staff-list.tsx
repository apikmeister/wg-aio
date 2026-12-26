"use client";

import { useState } from "react";
import Link from "next/link";
import { buttonVariants, Input, Label, TextField } from "@heroui/react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@/components/states";
import { formatPhone } from "@/lib/phone";
import { StaffLoadState } from "./problems";
import { useBranches, useBranchName, useStaff } from "./queries";
import type { Branch, StaffMember } from "./queries";
import { StatusChip } from "./widgets";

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
        <People staff={staff.data.staff} branches={branches.data.branches} />
      )}
    </div>
  );
}

type Member = StaffMember;
type Branches = Branch[];

// a search box, then everyone grouped by Branch, the people with no Branch last
function People({ staff, branches }: { staff: Member[]; branches: Branches }) {
  const t = useTranslations("staff");
  const branchName = useBranchName();
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const digits = needle.replace(/\D/g, "");
  const found = needle
    ? staff.filter(
        (m) =>
          m.displayName.toLowerCase().includes(needle) ||
          (m.email ?? "").toLowerCase().includes(needle) ||
          (digits.length > 2 && (m.phone ?? "").replace(/\D/g, "").includes(digits)),
      )
    : staff;
  const groups = [
    ...branches.map((b) => ({ key: b.id, title: branchName(b), people: found.filter((m) => m.branchId === b.id) })),
    { key: "none", title: t("noBranchGroup"), people: found.filter((m) => !m.branchId) },
  ].filter((g) => g.people.length > 0);
  return (
    <div className="flex flex-col gap-5">
      <TextField value={q} onChange={setQ} className="max-w-sm">
        <Label>{t("search")}</Label>
        <Input type="search" autoComplete="off" />
      </TextField>
      {groups.length === 0 ? (
        <p className="text-sm text-muted">{t("noMatch", { q: q.trim() })}</p>
      ) : (
        groups.map((g) => (
          <section key={g.key} aria-labelledby={`staff-${g.key}`} className="flex flex-col gap-2">
            <h2 id={`staff-${g.key}`} className="text-sm font-semibold text-muted">
              {t("groupCount", { group: g.title, count: g.people.length })}
            </h2>
            <ul aria-labelledby={`staff-${g.key}`} className="flex flex-col gap-2">
              {g.people.map((m) => (
                <Person key={m.id} member={m} />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

// the group heading already names the Branch, so the row only needs the role
function Person({ member: m }: { member: Member }) {
  const tRoles = useTranslations("roles");
  return (
    <li className="relative flex min-w-0 flex-col gap-1 rounded-[var(--radius)] border border-border bg-surface p-4 sm:flex-row sm:items-center sm:gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Link href={`/staff/${m.id}`} className="truncate font-semibold after:absolute after:inset-0 hover:underline">
          {m.displayName}
        </Link>
        <span className="text-sm text-muted">{tRoles(m.role)}</span>
      </div>
      <div className="flex min-w-0 flex-col gap-0.5 text-sm text-muted sm:items-end">
        {m.email && <span className="break-all">{m.email}</span>}
        {m.phone && <span className="tabular-nums">{formatPhone(m.phone)}</span>}
      </div>
      {m.status === "invited" && <StatusChip status={m.status} />}
    </li>
  );
}
