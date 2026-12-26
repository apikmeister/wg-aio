"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Button, Checkbox, FieldError, Input, Label, ListBox, Select, TextArea, TextField } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { BranchPicker } from "@/components/admin/branch-picker";
import { linkStyle } from "@/components/links";
import { ScreenProblem } from "@/components/problem-state";
import { SuccessBox } from "@/components/success-box";
import { problemFields } from "@/lib/api/browser";
import { localName } from "@/lib/club";
import { formatCount, formatRm, toSen } from "@/lib/format";
import type { Named } from "@/lib/club";
import type { Locale } from "@/lib/prefs";
import { ChangeList, LeaveGuard } from "./unsaved";
import type { Change } from "./unsaved";

// in the order the Settings page lists them, under their group's heading
export const AREAS = [
  { key: "prices", href: "/settings/prices", group: "bookings", password: true },
  { key: "durations", href: "/settings/durations", group: "bookings" },
  { key: "bookingTerms", href: "/settings/booking-terms", group: "bookings", password: true },
  { key: "branchHours", href: "/settings/branch-hours", group: "branches" },
  { key: "closedDates", href: "/settings/closed-dates", group: "branches" },
  { key: "bays", href: "/settings/bays", group: "branches" },
  { key: "branchServices", href: "/settings/branch-services", group: "branches" },
  { key: "clubNumbers", href: "/settings/club-numbers", group: "club", password: true },
  { key: "rewards", href: "/settings/rewards", group: "club" },
  { key: "careReminder", href: "/settings/care-reminder", group: "club" },
  { key: "showroomContact", href: "/settings/showroom-contact", group: "showroom" },
] as const;

export const AREA_GROUPS = ["bookings", "branches", "club", "showroom"] as const;

export type AreaKey = (typeof AREAS)[number]["key"];

export type Words = Record<Locale, string>;
export const NO_WORDS: Words = { en: "", ms: "", "zh-CN": "" };

// English always; another language only once it has words
export const textOf = (words: Words) => ({
  en: words.en,
  ...(words.ms ? { ms: words.ms } : {}),
  ...(words["zh-CN"] ? { "zh-CN": words["zh-CN"] } : {}),
});

// one row of a table changed, the rest kept
export const updateAt = <T,>(all: T[], i: number, next: Partial<T>) =>
  all.map((row, j) => (j === i ? { ...row, ...next } : row));

// a Branch's or Service's name in the reader's language
export function useNamed() {
  const locale = useLocale();
  return (item: { name: Named }) => localName(item.name, locale);
}

// a big number with its separators, "45,000" or "1,200.00", and as typed while it's being edited
export function BigNumberInput({
  value,
  onType,
  rm = false,
}: {
  value: string;
  onType: (v: string) => void;
  rm?: boolean;
}) {
  const locale = useLocale();
  const [editing, setEditing] = useState(false);
  const sen = rm ? toSen(value) : null;
  const shown = rm
    ? sen === null
      ? value
      : formatRm(sen, locale).replace(/^RM\s/, "")
    : /^\d{1,9}$/.test(value.trim())
      ? formatCount(Number(value), locale)
      : value;
  return (
    <Input
      inputMode={rm ? "decimal" : "numeric"}
      autoComplete="off"
      className="tabular-nums"
      value={editing ? value : shown}
      onChange={(e) => onType(e.target.value.replaceAll(",", ""))}
      onFocus={() => setEditing(true)}
      onBlur={() => setEditing(false)}
    />
  );
}

type PickableBranch = { id: string; name: Named };

// one Branch at a time; a refused row on another Branch brings that Branch up, so its field shows
export function useBranchChoice(branches: PickableBranch[], unsaved: string[] = []) {
  const t = useTranslations("settings");
  const named = useNamed();
  const [branchId, setBranchId] = useState(branches[0]!.id);
  const picker =
    branches.length > 1 ? (
      <BranchPicker
        label={t("branch")}
        value={branchId}
        onChange={setBranchId}
        branches={branches.map((b) => ({ id: b.id, name: named(b) }))}
        marked={unsaved}
        markLabel={t("unsaved.branchMark")}
      />
    ) : null;
  const showRefused = (error: unknown, list: string, rows: { branchId: string }[], fields: string[]) => {
    const [first] = problemFields(
      error,
      rows.flatMap((_, i) => fields.map((f) => `${list}.${i}.${f}`)),
    );
    const row = first === undefined ? undefined : rows[Number(first.split(".")[1])];
    if (row) setBranchId(row.branchId);
  };
  return { branchId, branch: branches.find((b) => b.id === branchId)!, picker, showRefused };
}

// a Thin settings page: the way back, its title, then its one table
export function AreaScreen({ area, back = true, children }: { area: AreaKey; back?: boolean; children: ReactNode }) {
  const t = useTranslations("settings");
  return (
    <div className="flex w-full max-w-3xl min-w-0 flex-col gap-5">
      {back && (
        <Link href="/settings" className={`self-start ${linkStyle}`}>
          {t("back")}
        </Link>
      )}
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t(`areas.${area}.title`)}</h1>
        <p className="text-sm text-muted">{t(`areas.${area}.lead`)}</p>
      </div>
      {children}
    </div>
  );
}

// a form's fields, held still while it saves: the server's answer replaces them, so a later change would be lost
export function HeldWhile({ saving, children }: { saving: boolean; children: ReactNode }) {
  return (
    <div inert={saving} className="contents">
      {children}
    </div>
  );
}

// what went wrong, that it saved, and the button; an area's own words for a problem come first
export function AreaSave({
  area,
  saving,
  label,
  changes,
}: {
  area: AreaKey;
  saving: { error: unknown; isPending: boolean; isSuccess: boolean };
  label?: string | undefined;
  changes: Change[];
}) {
  const t = useTranslations("settings");
  const dirty = changes.length > 0;
  return (
    <div className="flex flex-col gap-4 border-t border-separator pt-4">
      <LeaveGuard dirty={dirty && !saving.isPending} />
      <ScreenProblem error={saving.error} messages={[`settings.${area}`, "settings"]} />
      {saving.isSuccess && !dirty ? (
        <SuccessBox title={t("saved")}>
          <p className="text-sm">{t("savedBody")}</p>
        </SuccessBox>
      ) : (
        <ChangeList changes={changes} />
      )}
      <Button
        type="submit"
        variant="primary"
        className="self-start"
        isPending={saving.isPending}
        isDisabled={!dirty || changes.some((c) => c.bad)}
      >
        {label ?? t("save")}
      </Button>
    </div>
  );
}

// one field in a table cell, its label read out but not shown
export function CellField({
  label,
  value,
  onChange,
  invalid = false,
  type = "text",
  step,
  showLabel = false,
  disabled = false,
  rows,
  changed = false,
  className = "min-w-24",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  disabled?: boolean;
  type?: "text" | "number" | "time" | "date" | "points" | "rm";
  step?: number;
  showLabel?: boolean;
  // more than one line of text
  rows?: number;
  // differs from what's saved
  changed?: boolean;
  className?: string;
}) {
  const t = useTranslations("settings");
  return (
    <TextField
      value={value}
      onChange={onChange}
      isInvalid={invalid}
      isDisabled={disabled}
      data-changed={changed || undefined}
      className={`${className} ${changed && !invalid ? "[&_input]:bg-accent-soft [&_input]:ring-2 [&_input]:ring-accent [&_textarea]:bg-accent-soft [&_textarea]:ring-2 [&_textarea]:ring-accent" : ""}`}
    >
      <Label className={showLabel ? undefined : "sr-only"}>{label}</Label>
      {rows ? (
        <TextArea rows={rows} />
      ) : type === "points" || type === "rm" ? (
        <BigNumberInput value={value} onType={onChange} rm={type === "rm"} />
      ) : (
        <Input
          type={type}
          {...(type === "number" ? { inputMode: step && step < 1 ? "decimal" : "numeric", min: 0, step } : {})}
        />
      )}
      <FieldError>{t("checkThis")}</FieldError>
    </TextField>
  );
}

export function TickBox({
  label,
  isSelected,
  onChange,
  showLabel = false,
  phoneLabel,
}: {
  label: string;
  isSelected: boolean;
  onChange: (on: boolean) => void;
  showLabel?: boolean;
  // a short word beside the box on a phone, where the column heading is hidden
  phoneLabel?: string;
}) {
  return (
    <Checkbox isSelected={isSelected} onChange={onChange}>
      <Checkbox.Content>
        <Checkbox.Control>
          <Checkbox.Indicator />
        </Checkbox.Control>
        <Label className={showLabel ? undefined : "sr-only"}>{label}</Label>
        {phoneLabel && (
          <span aria-hidden className="text-sm sm:hidden">
            {phoneLabel}
          </span>
        )}
      </Checkbox.Content>
    </Checkbox>
  );
}

// one choice from a short list, compact enough for a table cell
export function CellSelect<V extends string>({
  label,
  value,
  options,
  onChange,
  invalid = false,
  disabled = false,
  showLabel = false,
}: {
  label: string;
  value: V;
  options: { value: V; label: string }[];
  onChange: (value: V) => void;
  invalid?: boolean;
  disabled?: boolean;
  showLabel?: boolean;
}) {
  return (
    <Select
      className="min-w-32"
      value={value}
      onChange={(key) => {
        if (key !== null) onChange(String(key) as V);
      }}
      isInvalid={invalid}
      isDisabled={disabled}
    >
      <Label className={showLabel ? undefined : "sr-only"}>{label}</Label>
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {options.map((o) => (
            <ListBox.Item key={o.value} id={o.value} textValue={o.label}>
              {o.label}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}

// a wide table scrolls inside its own box, never the page
export function ScrollTable({
  label,
  stack = false,
  children,
}: {
  label: string;
  stack?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="-mx-1 overflow-x-auto px-1">
      <table aria-label={label} className={`w-full min-w-max border-collapse text-sm ${stack ? "wg-stack" : ""}`}>
        {children}
      </table>
    </div>
  );
}

export const th = "border-b border-separator px-2 py-2 text-left font-semibold text-muted";
export const td = "border-b border-separator px-2 py-2 align-middle";
