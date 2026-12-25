"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button, Chip, Disclosure } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { QueryState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow, problemFields } from "@/lib/api/browser";
import { localName } from "@/lib/club";
import type { Json } from "@/lib/club";
import { COMPANIES } from "@/lib/companies";
import { formatCount, formatRm, numberOf, rmInput, senOf, toSen } from "@/lib/format";
import { LOCALES } from "@/lib/prefs";
import type { Locale } from "@/lib/prefs";
import type { components } from "@wg/contract/client";
import {
  AreaSave,
  AreaScreen,
  CellField,
  CellSelect,
  NO_WORDS,
  TickBox,
  textOf,
  updateAt,
  useEcho,
  useNamed,
  HeldWhile,
} from "./area";
import type { Words } from "./area";
import type { Change } from "./unsaved";

type View = Json<"/api/admin/settings/rewards", "get">;
type Row = components["schemas"]["RewardRow"];
type Company = Row["company"];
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

// what the server can refuse on each Reward
const FIELDS = [
  "pointsCost",
  "company",
  "covers.valueSen",
  "covers.serviceId",
  ...LOCALES.flatMap((l) => [`name.${l}`, `description.${l}`]),
];
const fieldsOf = (count: number) =>
  Array.from({ length: count }, (_, i) => FIELDS.map((f) => `rewards.${i}.${f}`)).flat();

const wordsOf = (text: Row["name"]): Words => ({ en: text.en, ms: text.ms ?? "", "zh-CN": text["zh-CN"] ?? "" });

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
  pointsCost: numberOf(d.points),
  covers: d.covers === "value" ? { valueSen: senOf(d.valueRm) } : { serviceId: d.serviceId },
  active: d.active,
});

export function RewardsSettings() {
  const query = useQuery({ queryKey: KEY, queryFn: () => dataOrThrow(api.GET("/api/admin/settings/rewards")) });
  return (
    <AreaScreen area="rewards">
      {query.data ? <RewardsForm view={query.data} /> : <QueryState query={query} />}
    </AreaScreen>
  );
}

// one Reward open at a time; the rest stay a short line each
function RewardsForm({ view }: { view: View }) {
  const t = useTranslations("settings");
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState(() => view.rewards.map((r) => draftOf(r, view.services)));
  // what the server holds, kept here so a save counts as saved before the list reloads
  const [saved, setSaved] = useState(drafts);
  const [open, setOpen] = useState<number | null>(null);

  const save = useMutation({
    mutationFn: (sent: Edit[]) =>
      dataOrThrow(api.PUT("/api/admin/settings/rewards", { body: { rewards: sent as Sent } })),
    onSuccess: (saved) => {
      const now = saved.rewards.map((r) => draftOf(r, view.services));
      setDrafts(now);
      setSaved(now);
      // whether a Voucher has been got from each comes from the server
      void queryClient.invalidateQueries({ queryKey: KEY });
    },
    // a refused field in a closed Reward opens it, so the field shows
    onError: (error, sent) => {
      const [first] = problemFields(error, fieldsOf(sent.length));
      if (first !== undefined) setOpen(Number(first.split(".")[1]));
    },
  });

  const invalid = problemFields(save.error, fieldsOf(drafts.length));
  const named = useNamed();
  const locale = useLocale();
  // a short line per Reward; edited wording is flagged rather than shown in full
  const summary = (d: Draft) =>
    [
      t("rewards.pointsOf", { n: formatCount(numberOf(d.points) || 0, locale) }),
      d.covers === "value"
        ? (() => {
            const sen = toSen(d.valueRm);
            return sen === null ? d.valueRm : formatRm(sen, locale);
          })()
        : named(view.services.find((x) => x.id === d.serviceId) ?? { name: { en: "" } }),
      t(d.active ? "rewards.active" : "rewards.inactive"),
    ].join(" · ");
  const words = (d: Draft) => JSON.stringify([d.name, d.description, d.company]);
  const changes: Change[] = drafts.flatMap((d, i) => {
    const was = d.id === null ? undefined : saved.find((x) => x.id === d.id);
    const to = summary(d) + (was && words(was) !== words(d) ? ` · ${t("rewards.wordingEdited")}` : "");
    const from = was ? summary(was) : "";
    if (was && from === to) return [];
    return [{ key: String(i), label: d.name.en.trim() || t("rewards.newReward"), from, to }];
  });

  const change = (i: number, next: Partial<Draft>) => setDrafts((all) => updateAt(all, i, next));
  const add = () => {
    setDrafts((all) => [
      ...all,
      {
        id: null,
        company: "wg_detailing",
        name: NO_WORDS,
        description: NO_WORDS,
        points: "",
        covers: "value",
        valueRm: "",
        serviceId: view.services[0]?.id ?? "",
        active: true,
      },
    ]);
    setOpen(drafts.length);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(drafts.map(editOf));
  };

  return (
    <form aria-label={t("areas.rewards.title")} onSubmit={submit} noValidate className="flex flex-col gap-4">
      <HeldWhile saving={save.isPending}>
        {drafts.length === 0 ? (
          <EmptyState title={t("rewards.empty")} body={t("rewards.emptyBody")} />
        ) : (
          <ol
            aria-label={t("rewards.list")}
            className="flex flex-col divide-y divide-separator rounded-[var(--radius)] border border-border bg-surface"
          >
            {drafts.map((d, i) => (
              <li key={d.id ?? `new-${i}`}>
                <RewardItem
                  n={i + 1}
                  draft={d}
                  services={view.services}
                  open={open === i}
                  onOpen={(on) => setOpen(on ? i : null)}
                  onChange={(next) => change(i, next)}
                  invalid={(field) => invalid.includes(`rewards.${i}.${field}`)}
                  refused={invalid.some((path) => path.startsWith(`rewards.${i}.`))}
                  locked={view.rewards.some((r) => r.id === d.id && r.issued)}
                />
              </li>
            ))}
          </ol>
        )}
        <Button variant="secondary" size="sm" className="self-start" onPress={add}>
          {t("rewards.add")}
        </Button>
      </HeldWhile>
      {drafts.length > 0 && <AreaSave area="rewards" saving={save} changes={changes} />}
    </form>
  );
}

// its line says what it is and what's missing; opening it shows every field
function RewardItem({
  n,
  draft: d,
  services,
  open,
  onOpen,
  onChange,
  invalid,
  refused,
  locked,
}: {
  n: number;
  draft: Draft;
  services: View["services"];
  open: boolean;
  onOpen: (open: boolean) => void;
  onChange: (next: Partial<Draft>) => void;
  invalid: (field: string) => boolean;
  refused: boolean;
  locked: boolean;
}) {
  const t = useTranslations("settings.rewards");
  const tSettings = useTranslations("settings");
  const tLanguage = useTranslations("language");
  const locale = useLocale();
  const named = useNamed();
  const echo = useEcho();
  const label = (key: "nameIn" | "descriptionIn", l: Locale) => {
    const text = t(key, { language: tLanguage(l) });
    return l === "en" ? text : tSettings("optional", { label: text });
  };
  const missing = LOCALES.filter((l) => l !== "en" && (!d.name[l].trim() || !d.description[l].trim()));
  const points = echo.points(d.points);
  const words = (key: "name" | "description") =>
    LOCALES.map((l) => (
      <CellField
        key={l}
        label={label(key === "name" ? "nameIn" : "descriptionIn", l)}
        value={d[key][l]}
        onChange={(text) => onChange({ [key]: { ...d[key], [l]: text } })}
        invalid={invalid(`${key}.${l}`)}
        disabled={key === "name" && locked}
        showLabel
        {...(key === "description" ? { rows: 3 } : {})}
        className="min-w-0"
      />
    ));

  return (
    <Disclosure isExpanded={open} onExpandedChange={onOpen}>
      <Disclosure.Heading level={2}>
        <Disclosure.Trigger className="flex w-full items-center gap-3 px-4 py-3 text-left">
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="font-semibold break-words">
              {d.name.en.trim() ? localName(textOf(d.name), locale) : t("newReward")}
            </span>
            <span className="text-sm text-muted">
              {[COMPANY_NAMES[d.company], points, d.active ? t("active") : t("inactive")].filter(Boolean).join(" · ")}
            </span>
            {(missing.length > 0 || refused) && (
              <span className="flex flex-wrap gap-1.5">
                {refused && (
                  <Chip size="sm" variant="soft" color="danger">
                    {t("refused")}
                  </Chip>
                )}
                {missing.map((l) => (
                  <Chip key={l} size="sm" variant="soft" color="warning">
                    {t("missingIn", { language: tLanguage(l) })}
                  </Chip>
                ))}
              </span>
            )}
          </span>
          <Disclosure.Indicator />
        </Disclosure.Trigger>
      </Disclosure.Heading>
      <Disclosure.Content>
        <Disclosure.Body className="px-4 pb-4">
          <fieldset className="flex min-w-0 flex-col gap-3">
            <legend className="sr-only">{t("reward", { n })}</legend>
            {locked && <p className="text-sm text-muted">{t("locked")}</p>}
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
                hint={points}
                className="min-w-0"
              />
              <CellSelect
                label={t("company")}
                value={d.company}
                options={(Object.keys(COMPANY_NAMES) as Company[]).map((c) => ({
                  value: c,
                  label: COMPANY_NAMES[c],
                }))}
                onChange={(company) => onChange({ company })}
                invalid={invalid("company")}
                disabled={locked}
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
                disabled={locked}
                showLabel
              />
              {d.covers === "value" ? (
                <CellField
                  label={t("valueRm")}
                  value={d.valueRm}
                  onChange={(valueRm) => onChange({ valueRm })}
                  invalid={invalid("covers.valueSen")}
                  disabled={locked}
                  type="number"
                  step={0.01}
                  showLabel
                  hint={echo.rm(d.valueRm)}
                  className="min-w-0"
                />
              ) : (
                <CellSelect
                  label={t("service")}
                  value={d.serviceId}
                  options={services.map((s) => ({ value: s.id, label: named(s) }))}
                  onChange={(serviceId) => onChange({ serviceId })}
                  invalid={invalid("covers.serviceId")}
                  disabled={locked}
                  showLabel
                />
              )}
              <div className="flex items-end pb-2">
                <TickBox
                  label={t("active")}
                  isSelected={d.active}
                  onChange={(active) => onChange({ active })}
                  showLabel
                />
              </div>
            </div>
          </fieldset>
        </Disclosure.Body>
      </Disclosure.Content>
    </Disclosure>
  );
}
