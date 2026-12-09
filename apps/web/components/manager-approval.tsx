"use client";

import { useState } from "react";
import { Input, Label, RadioGroup, TextArea, TextField } from "@heroui/react";
import type { components } from "@wg/contract/client";
import { useTranslations } from "next-intl";
import { RadioOption } from "@/components/customer-fields";
import { SIX_DIGITS } from "@/lib/format";

export type Approver = { id: string; name: string };
export type ManagerApprovalBody = components["schemas"]["ManagerApprovalBody"];

// a manager's name, PIN and reason for one action; the body is null until all three are there
export function useManagerApproval() {
  const [approver, setApprover] = useState<string | null>(null);
  const [pin, setPin] = useState("");
  const [reason, setReason] = useState("");
  const body: ManagerApprovalBody | null =
    approver !== null && SIX_DIGITS.test(pin) && reason.trim() !== ""
      ? { approverLoginId: approver, pin, reason: reason.trim() }
      : null;
  return { approver, setApprover, pin, setPin, reason, setReason, body };
}

export function ManagerApprovalFields({
  approvers,
  approval,
}: {
  approvers: Approver[];
  approval: ReturnType<typeof useManagerApproval>;
}) {
  const t = useTranslations("managerApproval");
  return (
    <>
      {approvers.length === 0 ? (
        <p className="text-sm font-medium">{t("noApprovers")}</p>
      ) : (
        <RadioGroup value={approval.approver} onChange={approval.setApprover} className="flex flex-col gap-2">
          <Label>{t("approver")}</Label>
          {approvers.map((a) => (
            <RadioOption key={a.id} value={a.id}>
              {a.name}
            </RadioOption>
          ))}
        </RadioGroup>
      )}
      <TextField value={approval.pin} onChange={approval.setPin}>
        <Label>{t("pin")}</Label>
        <Input type="password" inputMode="numeric" autoComplete="off" maxLength={6} className="max-w-40" />
      </TextField>
      <TextField value={approval.reason} onChange={approval.setReason}>
        <Label>{t("reason")}</Label>
        <TextArea rows={2} />
      </TextField>
    </>
  );
}
