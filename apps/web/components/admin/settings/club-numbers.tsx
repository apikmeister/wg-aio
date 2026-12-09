"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button, FieldError, Input, Label, TextField } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Panel } from "@/components/jobs/panel";
import { QueryState, ScreenProblem } from "@/components/problem-state";
import { SuccessBox } from "@/components/success-box";
import { api, dataOrThrow, problemFields } from "@/lib/api/browser";
import type { Json } from "@/lib/club";
import { toSen } from "@/lib/format";
import { PasswordField, SETTINGS_PROBLEMS } from "./password";

type Club = Json<"/api/admin/settings/club", "get">;
type Branch = Record<string, unknown>;
// sen fields are typed and shown in ringgit; the rest as they come
type Kind = "count" | "decimal" | "rm";
type Field = { path: string; kind: Kind };
type Values = Record<string, string>;

export const CLUB_KEY = ["admin", "settings", "club"] as const;

const TIERS = ["silver", "gold", "platinum", "black"] as const;

const f = (path: string, kind: Kind = "count"): Field => ({ path, kind });
const tierFields = (tier: string) => [
  f(`tiers.${tier}.threshold`),
  f(`tiers.${tier}.discountPct`),
  f(`tiers.${tier}.multiplier`, "decimal"),
];

const SECTIONS = {
  earn: [f("earn.detailingPointsPerRm"), f("earn.carRmPerPoint")],
  points: [f("pendingDays.job"), f("pendingDays.car"), f("expiryMonths"), f("referralPoints")],
  deposits: [f("deposits.bookingFixedSen", "rm"), f("deposits.bookingMinSen", "rm"), f("deposits.quotationPct")],
  cars: [f("carDiscountCapSen", "rm"), f("vouchers.months"), f("vouchers.cancelledReturnDays")],
} as const;

const FIELDS: Field[] = [...Object.values(SECTIONS).flat(), ...TIERS.flatMap(tierFields)];

const valueAt = (club: Club, path: string) =>
  path.split(".").reduce<unknown>((at, step) => (at as Branch)[step], club) as number;

const valuesFrom = (club: Club): Values =>
  Object.fromEntries(
    FIELDS.map(({ path, kind }) => {
      const n = valueAt(club, path);
      return [path, kind === "rm" ? (n / 100).toFixed(2) : String(n)];
    }),
  );

// anything that isn't a number is sent as null, for the server to refuse by name
const asNumber = (text: string, kind: Kind) =>
  kind === "rm" ? (toSen(text) ?? Number.NaN) : text.trim() === "" ? Number.NaN : Number(text);

function clubFrom(values: Values): Club {
  const club: Branch = {};
  for (const { path, kind } of FIELDS) {
    const steps = path.split(".");
    const parent = steps.slice(0, -1).reduce<Branch>((at, step) => (at[step] ??= {}) as Branch, club);
    parent[steps.at(-1)!] = asNumber(values[path] ?? "", kind);
  }
  return club as Club;
}

export function ClubNumbersSettings() {
  const t = useTranslations("settings.club");
  const club = useQuery({
    queryKey: CLUB_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/admin/settings/club")),
  });

  return (
    <Panel title={t("title")} body={t("lead")} live={false}>
      {club.data ? <ClubForm club={club.data} /> : <QueryState query={club} rows={3} />}
    </Panel>
  );
}

function ClubForm({ club }: { club: Club }) {
  const t = useTranslations("settings.club");
  const tTiers = useTranslations("club.tiers");
  const queryClient = useQueryClient();
  const [values, setValues] = useState(() => valuesFrom(club));
  const [password, setPassword] = useState("");

  const save = useMutation({
    mutationFn: async () => {
      await dataOrThrow(api.POST("/api/admin/auth/reauth", { body: { password } }));
      return dataOrThrow(api.PUT("/api/admin/settings/club", { body: clubFrom(values) }));
    },
    onSuccess: (saved) => {
      setPassword("");
      setValues(valuesFrom(saved));
      queryClient.setQueryData(CLUB_KEY, saved);
    },
  });

  const invalid = problemFields(save.error, ["tiers", ...FIELDS.map((x) => x.path)]);
  const input = ({ path, kind }: Field) => (
    <TextField
      key={path}
      value={values[path] ?? ""}
      onChange={(text) => setValues((v) => ({ ...v, [path]: text }))}
      isInvalid={invalid.includes(path)}
    >
      <Label>{t(`fields.${path.startsWith("tiers.") ? `tier.${path.split(".").at(-1)}` : path}`)}</Label>
      <Input
        type="number"
        inputMode={kind === "count" ? "numeric" : "decimal"}
        step={kind === "count" ? 1 : 0.01}
        min={0}
      />
      <FieldError>{t("checkNumber")}</FieldError>
    </TextField>
  );
  const section = (name: keyof typeof SECTIONS) => (
    <fieldset key={name} className="flex min-w-0 flex-col gap-3">
      <legend className="wg-display mb-2 text-base font-bold">{t(`sections.${name}`)}</legend>
      <div className="grid gap-4 sm:grid-cols-2">{SECTIONS[name].map(input)}</div>
    </fieldset>
  );

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <form aria-label={t("title")} onSubmit={submit} noValidate className="flex flex-col gap-6">
      {section("earn")}
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="wg-display mb-2 text-base font-bold">{t("sections.tiers")}</legend>
        {invalid.includes("tiers") && <p className="text-sm text-danger">{t("tiersClimb")}</p>}
        {TIERS.map((tier) => (
          <fieldset key={tier} className="flex min-w-0 flex-col gap-2 rounded-[var(--radius)] border border-border p-3">
            <legend className="px-1 text-sm font-semibold">{tTiers(tier)}</legend>
            <div className="grid gap-3 sm:grid-cols-3">{tierFields(tier).map(input)}</div>
          </fieldset>
        ))}
      </fieldset>
      {section("points")}
      {section("deposits")}
      {section("cars")}
      <div className="flex flex-col gap-4 border-t border-separator pt-4">
        <PasswordField value={password} onChange={setPassword} isDisabled={save.isPending} />
        <ScreenProblem error={save.error} messages={["settings.club", ...SETTINGS_PROBLEMS]} />
        {save.isSuccess && (
          <SuccessBox title={t("savedTitle")}>
            <p className="text-sm">{t("savedBody")}</p>
          </SuccessBox>
        )}
        <Button
          type="submit"
          variant="primary"
          className="self-start"
          isPending={save.isPending}
          isDisabled={!password}
        >
          {t("save")}
        </Button>
      </div>
    </form>
  );
}
