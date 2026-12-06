"use client";

import { Alert, Chip, FieldError, Label, Radio, RadioGroup } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import type { STAFF_ROLES } from "@wg/contract";
import { useTranslations } from "next-intl";
import { ProblemState, useProblemText } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";

export const STAFF_KEY = ["admin", "staff"] as const;

export type Role = (typeof STAFF_ROLES)[number];
export const ROLES = [
  "owner",
  "branch_manager",
  "front_desk",
  "detailer",
  "sales",
] as const satisfies typeof STAFF_ROLES;

// everyone the server lets this actor manage; it already left out the rest
export function useStaff() {
  return useQuery({
    queryKey: STAFF_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/admin/staff")),
  });
}

export type StaffMember = NonNullable<ReturnType<typeof useStaff>["data"]>["staff"][number];

// loading, refused or failed; null once the list is in
export function StaffLoadState({ staff }: { staff: ReturnType<typeof useStaff> }) {
  const t = useTranslations("staff");
  const tStates = useTranslations("states");
  if (staff.isPending) return <PageSkeleton label={tStates("loading")} />;
  if (!staff.isError) return null;
  if (problemInfo(staff.error).slug === "forbidden") return <EmptyState title={t("refused")} />;
  return <ProblemState error={staff.error} onRetry={() => void staff.refetch()} />;
}

const FIELDS = ["displayName", "email", "phone", "role", "language", "branchId"] as const;
export type Field = (typeof FIELDS)[number];

// the fields a validation problem names
export function flaggedFields(error: unknown): Field[] {
  const errors = (error as { errors?: unknown } | null)?.errors;
  if (!Array.isArray(errors)) return [];
  const paths = errors.map((e) => (e as { path?: unknown } | null)?.path);
  return FIELDS.filter((f) => paths.includes(f));
}

// the Staff wording for a problem, or the general one
export function useStaffProblemText() {
  const t = useTranslations("staff.problems");
  const general = useProblemText();
  return (error: unknown) => {
    const p = problemInfo(error);
    return t.has(p.slug as "forbidden") ? t(p.slug as "forbidden") : general(p);
  };
}

export function ProblemAlert({ error, details = [] }: { error: unknown; details?: string[] }) {
  const problemText = useStaffProblemText();
  return (
    <Alert status="danger">
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Description>{problemText(error)}</Alert.Description>
        {details.map((d) => (
          <Alert.Description key={d}>{d}</Alert.Description>
        ))}
      </Alert.Content>
    </Alert>
  );
}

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
  value: V;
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
      <div className="flex flex-wrap gap-x-5 gap-y-2">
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

export function InboxLink({ href }: { href: string }) {
  const t = useTranslations("staff");
  return (
    <a href={href} className="self-start text-sm font-semibold underline underline-offset-4">
      {t("openInbox")}
    </a>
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
