"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { QueryState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow, problemFields, problemInfo } from "@/lib/api/browser";
import type { Json } from "@/lib/club";
import { COMPANIES } from "@/lib/companies";
import { rmInput, toSen } from "@/lib/format";
import { LOCALES } from "@/lib/prefs";
import type { Locale } from "@/lib/prefs";
import type { components } from "@wg/contract/client";
import { AreaSave, AreaScreen, CellField, CellSelect, TickBox, useNamed, wholeNumber } from "./area";

type View = Json<"/api/admin/settings/rewards", "get">;
type Row = View["rewards"][number];
type Company = Row["company"];
type Words = Record<Locale, string>;
type Draft = {
  id: string | null;
  company: Company;
  name: Words;
  description: Words;
  points: string;
  covers: "value" | "service";
  valueRm: string;
  serviceId: string;
  active: boolean;
};
type Edit = Omit<Row, "id"> & { id: string | null };
// the generated type keeps the row's required id; the server takes null for a new Reward
type Sent = components["schemas"]["RewardsSetting"]["rewards"];

const KEY = ["admin", "settings", "rewards"] as const;
const COMPANY_NAMES: Record<Company, string> = { wg_detailing: COMPANIES[0], wg_automotives: COMPANIES[1] };

const wordsOf = (text: Row["name"]): Words => ({ en: text.en, ms: text.ms ?? "", "zh-CN": text["zh-CN"] ?? "" });
// English always; another language only once it has words
const textOf = (words: Words) => ({
  en: words.en,
  ...(words.ms ? { ms: words.ms } : {}),
  ...(words["zh-CN"] ? { "zh-CN": words["zh-CN"] } : {}),
});

const draftOf = (r: Row, services: View["services"]): Draft => ({
  id: r.id,
  company: r.company,
  name: wordsOf(r.name),
  description: wordsOf(r.description),
  points: String(r.pointsCost),
  covers: "valueSen" in r.covers ? "value" : "service",
  valueRm: "valueSen" in r.covers ? rmInput(r.covers.valueSen) : "",
  serviceId: "serviceId" in r.covers ? r.covers.serviceId : (services[0]?.id ?? ""),
  active: r.active,
});

const editOf = (d: Draft): Edit => ({
  id: d.id,
  company: d.company,
  name: textOf(d.name),
  description: textOf(d.description),
  pointsCost: wholeNumber(d.points),
  covers: d.covers === "value" ? { valueSen: toSen(d.valueRm) ?? Number.NaN } : { serviceId: d.serviceId },
  active: d.active,
});

// what a Voucher carries from its Reward, so what the server keeps once one is got
const whatItIs = (r: Pick<Edit, "name" | "covers" | "company">) =>
  JSON.stringify([r.name.en, r.name.ms, r.name["zh-CN"], r.covers, r.company]);

export function RewardsSettings() {
  const query = useQuery({ queryKey: KEY, queryFn: () => dataOrThrow(api.GET("/api/admin/settings/rewards")) });
  return (
    <AreaScreen area="rewards">
      {query.data ? <RewardsForm view={query.data} /> : <QueryState query={query} />}
    </AreaScreen>
  );
}

function RewardsForm({ view }: { view: View }) {
  const t = useTranslations("settings");
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState(() => view.rewards.map((r) => draftOf(r, view.services)));

  const save = useMutation({
    mutationFn: (sent: Edit[]) =>
      dataOrThrow(api.PUT("/api/admin/settings/rewards", { body: { rewards: sent as Sent } })),
    onSuccess: (saved) => {
      setDrafts(saved.rewards.map((r) => draftOf(r, view.services)));
      queryClient.setQueryData(KEY, { ...view, rewards: saved.rewards });
    },
  });

  // which of the sent Rewards changed what the server keeps once a Voucher is got
  const locked =
    problemInfo(save.error).slug === "reward-issued"
      ? (save.variables ?? []).flatMap((sent, i) => {
          const was = view.rewards.find((r) => r.id === sent.id);
          return was && whatItIs(was) !== whatItIs(sent) ? [i] : [];
        })
      : [];
  const known = drafts.flatMap((_, i) =>
    [
      "pointsCost",
      "company",
      "covers.valueSen",
      "covers.serviceId",
      ...LOCALES.flatMap((l) => [`name.${l}`, `description.${l}`]),
    ].map((f) => `rewards.${i}.${f}`),
  );
  const invalid = problemFields(save.error, known);

  const change = (i: number, next: Partial<Draft>) =>
    setDrafts((all) => all.map((d, j) => (j === i ? { ...d, ...next } : d)));
  const add = () =>
    setDrafts((all) => [
      ...all,
      {
        id: null,
        company: "wg_detailing",
        name: { en: "", ms: "", "zh-CN": "" },
        description: { en: "", ms: "", "zh-CN": "" },
        points: "",
        covers: "value",
        valueRm: "",
        serviceId: view.services[0]?.id ?? "",
        active: true,
      },
    ]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(drafts.map(editOf));
  };

  return (
    <form aria-label={t("areas.rewards.title")} onSubmit={submit} noValidate className="flex flex-col gap-4">
      {drafts.length === 0 ? (
        <EmptyState title={t("rewards.empty")} body={t("rewards.emptyBody")} />
      ) : (
        <ol aria-label={t("rewards.list")} className="flex flex-col gap-4">
          {drafts.map((d, i) => (
            <li key={d.id ?? `new-${i}`}>
              <RewardFields
                n={i + 1}
                draft={d}
                services={view.services}
                onChange={(next) => change(i, next)}
                invalid={(field) => invalid.includes(`rewards.${i}.${field}`)}
                locked={locked.includes(i)}
              />
            </li>
          ))}
        </ol>
      )}
      <Button variant="secondary" size="sm" className="self-start" onPress={add}>
        {t("rewards.add")}
      </Button>
      {drafts.length > 0 && <AreaSave area="rewards" saving={save} />}
    </form>
  );
}

function RewardFields({
  n,
  draft: d,
  services,
  onChange,
  invalid,
  locked,
}: {
  n: number;
  draft: Draft;
  services: View["services"];
  onChange: (next: Partial<Draft>) => void;
  invalid: (field: string) => boolean;
  locked: boolean;
}) {
  const t = useTranslations("settings.rewards");
  const tSettings = useTranslations("settings");
  const tLanguage = useTranslations("language");
  const named = useNamed();
  const label = (key: "nameIn" | "descriptionIn", l: Locale) => {
    const text = t(key, { language: tLanguage(l) });
    return l === "en" ? text : tSettings("optional", { label: text });
  };
  const words = (key: "name" | "description") =>
    LOCALES.map((l) => (
      <CellField
        key={l}
        label={label(key === "name" ? "nameIn" : "descriptionIn", l)}
        value={d[key][l]}
        onChange={(text) => onChange({ [key]: { ...d[key], [l]: text } })}
        invalid={invalid(`${key}.${l}`) || (key === "name" && locked)}
        showLabel
        className="min-w-0"
      />
    ));

  return (
    <fieldset className="flex min-w-0 flex-col gap-3 rounded-[var(--radius)] border border-border p-3">
      <legend className="px-1 text-sm font-semibold">{t("reward", { n })}</legend>
      {locked && <p className="text-sm text-danger">{t("locked")}</p>}
      <div className="grid gap-3 sm:grid-cols-3">{words("name")}</div>
      <div className="grid gap-3 sm:grid-cols-3">{words("description")}</div>
      <div className="grid gap-3 sm:grid-cols-3">
        <CellField
          label={t("pointsCost")}
          value={d.points}
          onChange={(points) => onChange({ points })}
          invalid={invalid("pointsCost")}
          type="number"
          step={1}
          showLabel
          className="min-w-0"
        />
        <CellSelect
          label={t("company")}
          value={d.company}
          options={(Object.keys(COMPANY_NAMES) as Company[]).map((c) => ({ value: c, label: COMPANY_NAMES[c] }))}
          onChange={(company) => onChange({ company })}
          invalid={invalid("company") || locked}
          showLabel
        />
        <CellSelect
          label={t("covers")}
          value={d.covers}
          options={[
            { value: "value", label: t("coversValue") },
            { value: "service", label: t("coversService") },
          ]}
          onChange={(covers) => onChange({ covers })}
          invalid={locked}
          showLabel
        />
        {d.covers === "value" ? (
          <CellField
            label={t("valueRm")}
            value={d.valueRm}
            onChange={(valueRm) => onChange({ valueRm })}
            invalid={invalid("covers.valueSen") || locked}
            type="number"
            step={0.01}
            showLabel
            className="min-w-0"
          />
        ) : (
          <CellSelect
            label={t("service")}
            value={d.serviceId}
            options={services.map((s) => ({ value: s.id, label: named(s) }))}
            onChange={(serviceId) => onChange({ serviceId })}
            invalid={invalid("covers.serviceId") || locked}
            showLabel
          />
        )}
        <div className="flex items-end pb-2">
          <TickBox label={t("active")} isSelected={d.active} onChange={(active) => onChange({ active })} showLabel />
        </div>
      </div>
    </fieldset>
  );
}
