"use client";

import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import Link from "next/link";
import { Button, Description, Input, Label, TextField } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import {
  Choice,
  InboxLink,
  ProblemAlert,
  ROLES,
  STAFF_KEY,
  StaffLoadState,
  StatusChip,
  flaggedFields,
  useStaff,
} from "./shared";
import type { Role, StaffMember } from "./shared";

type Props = { id: string; inboxHref: string | null };

// there's no single-person read, so the page finds them in the list the server already scoped
export function StaffDetail({ id, inboxHref }: Props) {
  const t = useTranslations("staff");
  const staff = useStaff();
  // once deactivated they leave the list, so remember who it was
  const [gone, setGone] = useState<string | null>(null);
  if (gone) {
    return (
      <div role="status" className="flex flex-col items-start gap-3 rounded-[var(--radius)] bg-surface p-5">
        <p className="font-semibold">{t("deactivated", { name: gone })}</p>
        <BackLink />
      </div>
    );
  }
  if (!staff.isSuccess) return <StaffLoadState staff={staff} />;
  const member = staff.data.staff.find((m) => m.id === id);
  if (!member) {
    return <EmptyState title={t("notFoundTitle")} body={t("notFoundBody")} action={<BackLink />} />;
  }
  return <Member member={member} inboxHref={inboxHref} onDeactivated={() => setGone(member.displayName)} />;
}

function BackLink() {
  const t = useTranslations("staff");
  return (
    <Link href="/staff" className="self-start text-sm font-semibold underline underline-offset-4">
      {t("back")}
    </Link>
  );
}

function Member({
  member,
  inboxHref,
  onDeactivated,
}: {
  member: StaffMember;
  inboxHref: string | null;
  onDeactivated: () => void;
}) {
  const t = useTranslations("staff");
  const tRoles = useTranslations("roles");
  const queryClient = useQueryClient();
  const path = { params: { path: { id: member.id } } };
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <Link href="/staff" className="self-start text-sm text-muted hover:underline">
          {t("back")}
        </Link>
        <h1 className="wg-display text-2xl font-bold break-words">{member.displayName}</h1>
        <p className="text-sm text-muted">{tRoles(member.role)}</p>
      </div>

      <Section title={t("details")}>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-[max-content_1fr]">
          {member.email && (
            <>
              <dt className="text-muted">{t("email")}</dt>
              <dd className="break-all">{member.email}</dd>
            </>
          )}
          {member.phone && (
            <>
              <dt className="text-muted">{t("phone")}</dt>
              <dd>{member.phone}</dd>
            </>
          )}
          <dt className="text-muted">{t("status")}</dt>
          <dd>
            <StatusChip status={member.status} />
          </dd>
        </dl>
      </Section>

      <ChangeRole member={member} />

      <ConfirmAction
        title={t("resetTitle")}
        lead={t("resetLead")}
        start={t("resetStart")}
        confirm={t("resetConfirm")}
        run={() => dataOrThrow(api.POST("/api/admin/staff/{id}/password-reset", path))}
        done={
          <div role="status" className="flex flex-col gap-2 text-sm">
            <p className="font-semibold">{t("resetDone")}</p>
            {inboxHref && <InboxLink href={inboxHref} />}
          </div>
        }
      />

      <ConfirmAction
        danger
        title={t("deactivateTitle")}
        lead={t("deactivateLead")}
        start={t("deactivateStart")}
        confirm={t("deactivateConfirm", { name: member.displayName })}
        run={() => dataOrThrow(api.POST("/api/admin/staff/{id}/deactivate", path))}
        onDone={() => {
          onDeactivated();
          void queryClient.invalidateQueries({ queryKey: STAFF_KEY });
        }}
      />
    </div>
  );
}

function ChangeRole({ member }: { member: StaffMember }) {
  const t = useTranslations("staff");
  const tRoles = useTranslations("roles");
  const queryClient = useQueryClient();
  const [role, setRole] = useState<Role>(member.role);
  const [password, setPassword] = useState("");

  const change = useMutation({
    mutationFn: async () => {
      await dataOrThrow(api.POST("/api/admin/auth/reauth", { body: { password } }));
      // the Branch stays as it is; the server says if the new role can't have it
      await dataOrThrow(
        api.PUT("/api/admin/staff/{id}/role", {
          params: { path: { id: member.id } },
          body: { role, branchId: member.branchId },
        }),
      );
      return role;
    },
    onSuccess: () => {
      setPassword("");
      void queryClient.invalidateQueries({ queryKey: STAFF_KEY });
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    change.mutate();
  };

  const branchError = change.isError && flaggedFields(change.error).includes("branchId");

  return (
    <Section title={t("changeRole")} lead={t("changeRoleLead")}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Choice
          label={t("newRole")}
          value={role}
          onChange={setRole}
          isDisabled={change.isPending}
          error={flaggedFields(change.error).includes("role") ? t("fieldErrors.role") : undefined}
          options={ROLES.map((r) => ({ value: r, label: tRoles(r) }))}
        />
        <TextField value={password} onChange={setPassword} isDisabled={change.isPending} className="max-w-sm">
          <Label>{t("yourPassword")}</Label>
          <Input type="password" autoComplete="current-password" />
          <Description>{t("passwordHint")}</Description>
        </TextField>
        {change.isError && (
          <ProblemAlert error={change.error} details={branchError ? [t("fieldErrors.branchId")] : []} />
        )}
        {change.isSuccess && (
          <p role="status" className="text-sm font-semibold">
            {t("roleChanged", { role: tRoles(change.data) })}
          </p>
        )}
        <Button type="submit" variant="primary" size="sm" className="self-start" isPending={change.isPending}>
          {t("changeRole")}
        </Button>
      </form>
    </Section>
  );
}

function ConfirmAction({
  title,
  lead,
  start,
  confirm,
  run,
  done,
  onDone,
  danger = false,
}: {
  title: string;
  lead: string;
  start: string;
  confirm: string;
  run: () => Promise<unknown>;
  done?: ReactNode;
  onDone?: () => void;
  danger?: boolean;
}) {
  const t = useTranslations("staff");
  const [confirming, setConfirming] = useState(false);
  const action = useMutation({
    mutationFn: run,
    onSuccess: () => {
      setConfirming(false);
      onDone?.();
    },
  });

  return (
    <Section title={title} lead={lead}>
      {!confirming ? (
        <Button
          variant={danger ? "danger-soft" : "outline"}
          size="sm"
          className="self-start"
          onPress={() => {
            action.reset();
            setConfirming(true);
          }}
        >
          {start}
        </Button>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            variant={danger ? "danger" : "primary"}
            size="sm"
            isPending={action.isPending}
            onPress={() => action.mutate()}
          >
            {confirm}
          </Button>
          <Button variant="ghost" size="sm" isDisabled={action.isPending} onPress={() => setConfirming(false)}>
            {t("cancel")}
          </Button>
        </div>
      )}
      {action.isError && <ProblemAlert error={action.error} />}
      {action.isSuccess && done}
    </Section>
  );
}

function Section({ title, lead, children }: { title: string; lead?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-5">
      <div className="flex flex-col gap-1">
        <h2 className="font-semibold">{title}</h2>
        {lead && <p className="max-w-prose text-sm text-muted">{lead}</p>}
      </div>
      {children}
    </section>
  );
}
