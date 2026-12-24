"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Chip, FieldError, Label, Radio, RadioGroup } from "@heroui/react";
import { useTranslations } from "next-intl";
import { linkStyle } from "@/components/links";
import { useBranchName } from "./queries";
import type { Branch, StaffMember } from "./queries";

type Option<V extends string> = { value: V; label: string };

export function Choice<V extends string>({
  label,
  value,
  options,
  onChange,
  isDisabled,
  error,
}: {
  label: string;
  value: V | null;
  options: Option<V>[];
  onChange: (value: V) => void;
  isDisabled?: boolean;
  error?: string | undefined;
}) {
  return (
    <RadioGroup
      value={value}
      onChange={(v) => onChange(v as V)}
      isDisabled={isDisabled ?? false}
      isInvalid={!!error}
      className="flex flex-col gap-2"
    >
      <Label>{label}</Label>
      <div className="flex flex-wrap gap-x-5 gap-y-2 pointer-coarse:gap-y-0">
        {options.map((o) => (
          <Radio key={o.value} value={o.value}>
            <Radio.Content>
              <Radio.Control>
                <Radio.Indicator />
              </Radio.Control>
              <Label>{o.label}</Label>
            </Radio.Content>
          </Radio>
        ))}
      </div>
      <FieldError>{error}</FieldError>
    </RadioGroup>
  );
}

export function BackLink() {
  const t = useTranslations("staff");
  return (
    <Link href="/staff" className={`self-start ${linkStyle}`}>
      {t("back")}
    </Link>
  );
}

export function InboxLink({ href }: { href: string }) {
  const t = useTranslations("staff");
  return (
    <a href={href} className={`self-start ${linkStyle}`}>
      {t("openInbox")}
    </a>
  );
}

export function SuccessPanel({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="flex flex-col items-start gap-3 rounded-[var(--radius)] bg-surface p-5">
      {children}
    </div>
  );
}

export function StatusChip({ status }: { status: StaffMember["status"] }) {
  const t = useTranslations("staff");
  return (
    <Chip size="sm" variant="soft" color={status === "invited" ? "warning" : "success"}>
      {t(status)}
    </Chip>
  );
}

// "Front Desk · Cheras", or just the role when it has no Branch
export function RoleLine({ member, branches }: { member: Pick<StaffMember, "role" | "branchId">; branches: Branch[] }) {
  const t = useTranslations("staff");
  const tRoles = useTranslations("roles");
  const branchName = useBranchName();
  const branch = branches.find((b) => b.id === member.branchId);
  return branch ? t("roleAtBranch", { role: tRoles(member.role), branch: branchName(branch) }) : tRoles(member.role);
}
