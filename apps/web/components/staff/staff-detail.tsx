"use client";

import { useId, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Button, Description, Input, Label, TextField } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { formatPhone } from "@/lib/phone";
import { StaffLoadState, StaffProblem, useFieldErrors } from "./problems";
import { STAFF_KEY, useBranchName, useBranches, useStaffMember } from "./queries";
import type { AssignableRole, Branch, Role, StaffMember } from "./queries";
import { BackLink, Choice, InboxLink, RoleLine, StatusChip, SuccessPanel } from "./widgets";

type Props = { id: string; inboxHref: string | null };

// a new id is a new person, so nothing carries over
export function StaffDetail({ id, inboxHref }: Props) {
  return <Detail key={id} id={id} inboxHref={inboxHref} />;
}

function Detail({ id, inboxHref }: Props) {
  const t = useTranslations("staff");
  const read = useStaffMember(id);
  const branches = useBranches();
  // once deactivated they're gone from the server's view, so remember who it was
  const [gone, setGone] = useState<string | null>(null);
  if (gone) {
    return (
      <SuccessPanel>
        <p className="font-semibold">{t("deactivated", { name: gone })}</p>
        <BackLink />
      </SuccessPanel>
    );
  }
  if (read.isError && problemInfo(read.error).slug === "not-found") {
    return <EmptyState title={t("notFoundTitle")} body={t("notFoundBody")} action={<BackLink />} />;
  }
  if (!read.isSuccess || !branches.isSuccess) return <StaffLoadState queries={[read, branches]} />;
  const { member, assignableRoles } = read.data;
  return (
    <Member
      member={member}
      roles={assignableRoles}
      branches={branches.data.branches}
      inboxHref={inboxHref}
      onDeactivated={() => setGone(member.displayName)}
    />
  );
}

function Member({
  member,
  roles,
  branches,
  inboxHref,
  onDeactivated,
}: {
  member: StaffMember;
  roles: AssignableRole[];
  branches: Branch[];
  inboxHref: string | null;
  onDeactivated: () => void;
}) {
  const t = useTranslations("staff");
  const branchName = useBranchName();
  const queryClient = useQueryClient();
  const byId = { params: { path: { id: member.id } } };
  const branch = branches.find((b) => b.id === member.branchId);
  const { actions } = member;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <BackLink />
        <h1 className="wg-display text-2xl font-bold break-words">{member.displayName}</h1>
        <p className="text-sm text-muted">
          <RoleLine member={member} branches={branches} />
        </p>
      </div>

      <Section title={t("details")}>
        <dl className="grid grid-cols-1 gap-x-6 gap-y-0.5 text-sm max-sm:[&>dd]:mb-2.5 sm:gap-y-3 sm:grid-cols-[max-content_1fr]">
          {member.email && (
            <>
              <dt className="text-muted">{t("email")}</dt>
              <dd className="break-all">{member.email}</dd>
            </>
          )}
          {member.phone && (
            <>
              <dt className="text-muted">{t("phone")}</dt>
              <dd className="tabular-nums">{formatPhone(member.phone)}</dd>
            </>
          )}
          {branch && (
            <>
              <dt className="text-muted">{t("branch")}</dt>
              <dd>{branchName(branch)}</dd>
            </>
          )}
          <dt className="text-muted">{t("status")}</dt>
          <dd>
            <StatusChip status={member.status} />
          </dd>
        </dl>
      </Section>

      {/* one form for both, so the Branch is never changed in two places */}
      {actions.changeRole ? (
        <ChangeRole member={member} roles={roles} branches={branches} canMoveBranch={actions.changeBranch} />
      ) : (
        actions.changeBranch && <ChangeBranch member={member} branches={branches} />
      )}

      {actions.resetPassword && (
        <ConfirmAction
          title={t("resetTitle")}
          lead={t("resetLead")}
          start={t("resetStart")}
          confirm={t("resetConfirm")}
          run={() => dataOrThrow(api.POST("/api/admin/staff/{id}/password-reset", byId))}
          done={
            <div role="status" className="flex flex-col gap-2 text-sm">
              <p className="font-semibold">{t("resetDone")}</p>
              {inboxHref && <InboxLink href={inboxHref} />}
            </div>
          }
        />
      )}

      {actions.deactivate && (
        <ConfirmAction
          danger
          title={t("deactivateTitle")}
          lead={t("deactivateLead")}
          start={t("deactivateStart")}
          confirm={t("deactivateConfirm", { name: member.displayName })}
          run={() => dataOrThrow(api.POST("/api/admin/staff/{id}/deactivate", byId))}
          onDone={() => {
            onDeactivated();
            void queryClient.invalidateQueries({ queryKey: STAFF_KEY });
          }}
        />
      )}
    </div>
  );
}

function ChangeRole({
  member,
  roles,
  branches,
  canMoveBranch,
}: {
  member: StaffMember;
  roles: AssignableRole[];
  branches: Branch[];
  canMoveBranch: boolean;
}) {
  const t = useTranslations("staff");
  const tRoles = useTranslations("roles");
  const branchName = useBranchName();
  const queryClient = useQueryClient();
  const [role, setRole] = useState<Role>(member.role);
  const [branchId, setBranchId] = useState<string | null>(
    member.branchId ?? (branches.length === 1 ? branches[0]!.id : null),
  );
  const [password, setPassword] = useState("");
  const needsBranch = roles.find((r) => r.role === role)?.needsBranch ?? false;
  const roleChanged = role !== member.role;
  const branchChanged = needsBranch && branchId !== member.branchId;
  // a new role asks for your password; moving Branch alone doesn't, where that's allowed on its own
  const asksPassword = roleChanged || !canMoveBranch;

  const change = useMutation({
    mutationFn: async (): Promise<string> => {
      if (!asksPassword) {
        await dataOrThrow(
          api.PUT("/api/admin/staff/{id}/branch", {
            params: { path: { id: member.id } },
            body: { branchId: branchId! },
          }),
        );
        return t("branchChanged", { branch: branchName(branches.find((b) => b.id === branchId)!) });
      }
      await dataOrThrow(api.POST("/api/admin/auth/reauth", { body: { password } }));
      await dataOrThrow(
        api.PUT("/api/admin/staff/{id}/role", {
          params: { path: { id: member.id } },
          body: { role, branchId: needsBranch ? branchId : null },
        }),
      );
      return t("roleChanged", { role: tRoles(role) });
    },
    onSuccess: () => {
      setPassword("");
      void queryClient.invalidateQueries({ queryKey: STAFF_KEY });
    },
  });
  const fieldError = useFieldErrors(change.error);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    change.mutate();
  };

  return (
    <Section
      title={t(canMoveBranch ? "changeRoleOrBranch" : "changeRole")}
      lead={t(canMoveBranch ? "changeRoleOrBranchLead" : "changeRoleLead")}
    >
      <form
        onSubmit={submit}
        aria-label={t(canMoveBranch ? "changeRoleOrBranch" : "changeRole")}
        className="flex flex-col gap-4"
        noValidate
      >
        <Choice
          label={t("newRole")}
          value={role}
          onChange={setRole}
          isDisabled={change.isPending}
          error={fieldError("role")}
          options={roles.map((r) => ({ value: r.role, label: tRoles(r.role) }))}
        />
        {needsBranch && (
          <Choice
            label={t("branch")}
            value={branchId}
            onChange={setBranchId}
            isDisabled={change.isPending}
            error={fieldError("branchId")}
            options={branches.map((b) => ({ value: b.id, label: branchName(b) }))}
          />
        )}
        {asksPassword && (
          <TextField value={password} onChange={setPassword} isDisabled={change.isPending} className="max-w-sm">
            <Label>{t("yourPassword")}</Label>
            <Input type="password" autoComplete="current-password" />
            <Description>{t("passwordHint")}</Description>
          </TextField>
        )}
        <StaffProblem
          error={change.error}
          details={needsBranch ? [] : [fieldError("branchId")]}
          onRetry={() => change.mutate()}
        />
        {change.isSuccess && (
          <p role="status" className="text-sm font-semibold">
            {change.data}
          </p>
        )}
        <Button
          type="submit"
          variant="primary"
          size="sm"
          className="self-start"
          isDisabled={!roleChanged && !branchChanged}
          isPending={change.isPending}
        >
          {t(roleChanged || !canMoveBranch ? "changeRole" : "moveBranch")}
        </Button>
      </form>
    </Section>
  );
}

function ChangeBranch({ member, branches }: { member: StaffMember; branches: Branch[] }) {
  const t = useTranslations("staff");
  const branchName = useBranchName();
  const queryClient = useQueryClient();
  const [branchId, setBranchId] = useState<string | null>(null);
  const others = branches.filter((b) => b.id !== member.branchId);

  const move = useMutation({
    mutationFn: async (to: Branch) => {
      await dataOrThrow(
        api.PUT("/api/admin/staff/{id}/branch", { params: { path: { id: member.id } }, body: { branchId: to.id } }),
      );
      return to;
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: STAFF_KEY }),
  });
  const fieldError = useFieldErrors(move.error);
  const chosen = others.find((b) => b.id === branchId);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (chosen) move.mutate(chosen);
  };

  return (
    <Section title={t("changeBranch")} lead={t("changeBranchLead")}>
      <form onSubmit={submit} aria-label={t("changeBranch")} className="flex flex-col gap-4" noValidate>
        <Choice
          label={t("newBranch")}
          value={branchId}
          onChange={setBranchId}
          isDisabled={move.isPending}
          error={fieldError("branchId")}
          options={others.map((b) => ({ value: b.id, label: branchName(b) }))}
        />
        <StaffProblem error={move.error} onRetry={() => chosen && move.mutate(chosen)} />
        {move.isSuccess && (
          <p role="status" className="text-sm font-semibold">
            {t("branchChanged", { branch: branchName(move.data) })}
          </p>
        )}
        <Button
          type="submit"
          variant="primary"
          size="sm"
          className="self-start"
          isDisabled={!chosen}
          isPending={move.isPending}
        >
          {t("moveBranch")}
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
      <StaffProblem error={action.error} onRetry={() => action.mutate()} />
      {action.isSuccess && done}
    </Section>
  );
}

function Section({ title, lead, children }: { title: string; lead?: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 id={headingId} className="font-semibold">
          {title}
        </h2>
        {lead && <p className="max-w-prose text-sm text-muted">{lead}</p>}
      </div>
      {children}
    </section>
  );
}
