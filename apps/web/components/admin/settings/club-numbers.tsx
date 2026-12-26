"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { FieldError, Input, Label, TextField } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { QueryState } from "@/components/problem-state";
import { SuccessBox } from "@/components/success-box";
import { api, dataOrThrow, problemFields } from "@/lib/api/browser";
import type { Json } from "@/lib/club";
import { formatCount, formatRm, numberOf, rmInput, senOf, toSen } from "@/lib/format";
import { AreaScreen, BigNumberInput, HeldWhile } from "./area";
import { PasswordSave, useSaveWithPassword } from "./password";
import { changesOf } from "./unsaved";

type Club = Json<"/api/admin/settings/club", "get">;
type Nested = Record<string, unknown>;
// sen fields are typed and shown in ringgit; the rest as they come
type Kind = "count" | "decimal" | "rm";
type Field = { path: string; kind: Kind; big: boolean };
type Values = Record<string, string>;

const CLUB_KEY = ["admin", "settings", "club"] as const;

const TIERS = ["silver", "gold", "platinum", "black"] as const;

const f = (path: string, kind: Kind = "count", big = kind === "rm"): Field => ({ path, kind, big });
const tierFields = (tier: string) => [
  f(`tiers.${tier}.threshold`, "count", true),
  f(`tiers.${tier}.discountPct`),
  f(`tiers.${tier}.multiplier`, "decimal"),
];

const SECTIONS = {
  earn: [f("earn.detailingPointsPerRm"), f("earn.carRmPerPoint", "count", true)],
  points: [f("pendingDays.job"), f("pendingDays.car"), f("expiryMonths"), f("referralPoints", "count", true)],
  deposits: [f("deposits.bookingFixedSen", "rm"), f("deposits.bookingMinSen", "rm"), f("deposits.quotationPct")],
  cars: [f("carDiscountCapSen", "rm"), f("vouchers.months"), f("vouchers.cancelledReturnDays")],
} as const;

const FIELDS: Field[] = [...Object.values(SECTIONS).flat(), ...TIERS.flatMap(tierFields)];

const valueAt = (club: Club, path: string) =>
  path.split(".").reduce<unknown>((at, step) => (at as Nested)[step], club) as number;

const valuesFrom = (club: Club): Values =>
  Object.fromEntries(
    FIELDS.map(({ path, kind }) => {
      const n = valueAt(club, path);
      return [path, kind === "rm" ? rmInput(n) : String(n)];
    }),
  );

const asNumber = (text: string, kind: Kind) => (kind === "rm" ? senOf(text) : numberOf(text));

function clubFrom(values: Values): Club {
  const club: Nested = {};
  for (const { path, kind } of FIELDS) {
    const steps = path.split(".");
    const parent = steps.slice(0, -1).reduce<Nested>((at, step) => (at[step] ??= {}) as Nested, club);
    parent[steps.at(-1)!] = asNumber(values[path] ?? "", kind);
  }
  return club as Club;
}

export function ClubNumbersSettings() {
  const club = useQuery({
    queryKey: CLUB_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/admin/settings/club")),
  });

  return (
    <AreaScreen area="clubNumbers">
      {club.data ? <ClubForm club={club.data} /> : <QueryState query={club} rows={3} />}
    </AreaScreen>
  );
}

function ClubForm({ club }: { club: Club }) {
  const t = useTranslations("settings.club");
  const tTiers = useTranslations("club.tiers");
  const queryClient = useQueryClient();
  const [values, setValues] = useState(() => valuesFrom(club));

  const save = useSaveWithPassword({
    save: (sent: Values) => dataOrThrow(api.PUT("/api/admin/settings/club", { body: clubFrom(sent) })),
    onSaved: (saved) => {
      setValues(valuesFrom(saved));
      queryClient.setQueryData(CLUB_KEY, saved);
    },
  });

  const invalid = problemFields(save.error, ["tiers", ...FIELDS.map((x) => x.path)]);
  const locale = useLocale();
  const labelOf = (path: string) => t(`fields.${path.startsWith("tiers.") ? `tier.${path.split(".").at(-1)}` : path}`);
  const saved = valuesFrom(club);
  const changes = FIELDS.flatMap(({ path, kind }) =>
    changesOf(
      [
        {
          key: path,
          where: path.startsWith("tiers.") ? tTiers(path.split(".")[1] as (typeof TIERS)[number]) : undefined,
          label: labelOf(path),
          was: saved[path] ?? "",
          now: values[path] ?? "",
        },
      ],
      (v) => {
        if (kind === "rm") {
          const sen = toSen(v);
          return sen === null ? v.trim() : formatRm(sen, locale);
        }
        return /^\d+$/.test(v.trim()) ? formatCount(Number(v), locale) : v.trim();
      },
      (v) => !(kind === "rm" ? toSen(v) !== null : kind === "count" ? /^\d+$/.test(v.trim()) : Number(v || "x") >= 0),
    ),
  );
  const input = ({ path, kind, big }: Field) => {
    return (
      <TextField
        key={path}
        value={values[path] ?? ""}
        onChange={(text) => setValues((v) => ({ ...v, [path]: text }))}
        isInvalid={invalid.includes(path) || changes.some((c) => c.key === path && c.bad)}
        className={
          changes.some((c) => c.key === path && !c.bad)
            ? "[&_input]:bg-accent-soft [&_input]:ring-2 [&_input]:ring-accent"
            : ""
        }
      >
        <Label>{labelOf(path)}</Label>
        {big ? (
          <BigNumberInput
            value={values[path] ?? ""}
            onType={(text) => setValues((v) => ({ ...v, [path]: text }))}
            rm={kind === "rm"}
          />
        ) : (
          <Input
            type="number"
            inputMode={kind === "count" ? "numeric" : "decimal"}
            step={kind === "count" ? 1 : 0.01}
            min={0}
          />
        )}
        <FieldError>{t("checkNumber")}</FieldError>
      </TextField>
    );
  };
  const section = (name: keyof typeof SECTIONS) => (
    <fieldset key={name} className="flex min-w-0 flex-col gap-3">
      <legend className="wg-display mb-2 text-base font-bold">{t(`sections.${name}`)}</legend>
      <div className="grid gap-4 sm:grid-cols-2">{SECTIONS[name].map(input)}</div>
    </fieldset>
  );

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(values);
  };

  return (
    <form aria-label={t("title")} onSubmit={submit} noValidate className="flex flex-col gap-6">
      <HeldWhile saving={save.isPending}>
        {section("earn")}
        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="wg-display mb-2 text-base font-bold">{t("sections.tiers")}</legend>
          {invalid.includes("tiers") && <p className="text-sm text-danger">{t("tiersClimb")}</p>}
          {TIERS.map((tier) => (
            <fieldset
              key={tier}
              className="flex min-w-0 flex-col gap-2 rounded-[var(--radius)] border border-border p-3"
            >
              <legend className="px-1 text-sm font-semibold">{tTiers(tier)}</legend>
              <div className="grid gap-3 sm:grid-cols-3">{tierFields(tier).map(input)}</div>
            </fieldset>
          ))}
        </fieldset>
        {section("points")}
        {section("deposits")}
        {section("cars")}
      </HeldWhile>
      <div className="flex flex-col gap-4 border-t border-separator pt-4">
        <PasswordSave saving={save} messages="settings.club" label={t("save")} changes={changes}>
          {save.isSuccess && changes.length === 0 && (
            <SuccessBox title={t("savedTitle")}>
              <p className="text-sm">{t("savedBody")}</p>
            </SuccessBox>
          )}
        </PasswordSave>
      </div>
    </form>
  );
}
