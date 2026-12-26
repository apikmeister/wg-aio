"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button, Description, FieldError, Input, Label, TextField } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { toIdentifier } from "@/lib/phone";
import { LOCALES } from "@/lib/prefs";
import type { Locale } from "@/lib/prefs";
import { StaffLoadState, StaffProblem, useFieldErrors } from "./problems";
import { STAFF_KEY, useBranchName, useBranches, useStaff } from "./queries";
import type { AssignableRole, Branch, Role } from "./queries";
import { BackLink, Choice, InboxLink, SuccessPanel } from "./widgets";

export function StaffInvite({ inboxHref }: { inboxHref: string | null }) {
  const t = useTranslations("staff");
  const staff = useStaff();
  const branches = useBranches();
  if (!staff.isSuccess || !branches.isSuccess) return <StaffLoadState queries={[staff, branches]} />;
  if (staff.data.assignableRoles.length === 0) return <EmptyState title={t("problems.forbidden")} />;
  return <InviteForm roles={staff.data.assignableRoles} branches={branches.data.branches} inboxHref={inboxHref} />;
}

function InviteForm({
  roles,
  branches,
  inboxHref,
}: {
  roles: AssignableRole[];
  branches: Branch[];
  inboxHref: string | null;
}) {
  const t = useTranslations("staff");
  const tRoles = useTranslations("roles");
  const tLanguage = useTranslations("language");
  const branchName = useBranchName();
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<Role>(() => (roles.find((r) => r.role === "front_desk") ?? roles[0]!).role);
  const [branchId, setBranchId] = useState<string | null>(branches.length === 1 ? branches[0]!.id : null);
  const [language, setLanguage] = useState<Locale>(locale as Locale);
  const needsBranch = roles.find((r) => r.role === role)?.needsBranch ?? false;

  const invite = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/admin/staff", {
          body: {
            role,
            branchId: needsBranch ? branchId : null,
            displayName,
            ...(email.trim() ? { email: email.trim() } : {}),
            ...(phone.trim() ? { phone: toIdentifier(phone) } : {}),
            language,
          },
        }),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: STAFF_KEY }),
  });

  const startOver = () => {
    setDisplayName("");
    setEmail("");
    setPhone("");
    invite.reset();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    invite.mutate();
  };

  const fieldError = useFieldErrors(invite.error);

  if (invite.isSuccess) {
    return (
      <SuccessPanel>
        <p className="font-semibold">{t("inviteSent", { name: displayName })}</p>
        {inboxHref && <InboxLink href={inboxHref} />}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button variant="secondary" size="sm" onPress={startOver}>
            {t("inviteAnother")}
          </Button>
          <BackLink />
        </div>
      </SuccessPanel>
    );
  }

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-5" noValidate>
      <TextField value={displayName} onChange={setDisplayName} isInvalid={!!fieldError("displayName")}>
        <Label>{t("displayName")}</Label>
        <Input autoComplete="off" />
        <FieldError>{fieldError("displayName")}</FieldError>
      </TextField>
      <div className="flex flex-col gap-3">
        <TextField value={email} onChange={setEmail} isInvalid={!!fieldError("email")}>
          <Label>{t("email")}</Label>
          <Input type="email" autoComplete="off" />
          <FieldError>{fieldError("email")}</FieldError>
        </TextField>
        <TextField value={phone} onChange={setPhone} isInvalid={!!fieldError("phone")}>
          <Label>{t("phone")}</Label>
          <Input type="tel" inputMode="tel" autoComplete="off" placeholder={t("phonePlaceholder")} />
          <Description>{t("contactHint")}</Description>
          <FieldError>{fieldError("phone")}</FieldError>
        </TextField>
      </div>
      <Choice
        label={t("role")}
        value={role}
        onChange={setRole}
        error={fieldError("role")}
        options={byFloorFirst(roles).map((r) => ({ value: r.role, label: tRoles(r.role) }))}
      />
      {needsBranch && (
        <Choice
          label={t("branch")}
          value={branchId}
          onChange={setBranchId}
          error={fieldError("branchId")}
          options={branches.map((b) => ({ value: b.id, label: branchName(b) }))}
        />
      )}
      <Choice
        label={t("language")}
        value={language}
        onChange={setLanguage}
        error={fieldError("language")}
        options={LOCALES.map((l) => ({ value: l, label: tLanguage(l) }))}
      />
      <StaffProblem
        error={invite.error}
        details={needsBranch ? [] : [fieldError("branchId")]}
        onRetry={() => invite.mutate()}
      />
      <Button type="submit" variant="primary" className="self-start" isPending={invite.isPending}>
        {t("sendInvite")}
      </Button>
    </form>
  );
}

// most invites are for the floor, so those come first and the Owner last
const INVITE_ORDER: Role[] = ["front_desk", "detailer", "branch_manager", "sales", "owner"];
const byFloorFirst = (roles: AssignableRole[]) =>
  [...roles].sort((a, b) => INVITE_ORDER.indexOf(a.role) - INVITE_ORDER.indexOf(b.role));
