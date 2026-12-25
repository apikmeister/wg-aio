"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Checkbox, Chip, Description, FieldError, Input, Label, TextArea, TextField } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { TERMS_TEXT_MAX } from "@wg/contract/client";
import { useLocale, useTranslations } from "next-intl";
import { QueryState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { SuccessBox } from "@/components/success-box";
import { api, dataOrThrow, problemFields, problemInfo } from "@/lib/api/browser";
import { localName } from "@/lib/club";
import type { Json } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount } from "@/lib/format";
import { LOCALES } from "@/lib/prefs";
import type { Locale } from "@/lib/prefs";
import { AreaScreen, HeldWhile } from "./area";
import { PasswordSave, useSaveWithPassword } from "./password";
import type { Change } from "./unsaved";

type Versions = Json<"/api/admin/settings/booking-terms", "get">;
type Version = Versions["versions"][number];
type DepositRule = Version["depositRule"];

const TERMS_KEY = ["admin", "settings", "booking-terms"] as const;

const RULES = ["refundBeforeCutoff", "keepInsideCutoff", "keepOnNoShow"] as const;
const FIRST_RULE: DepositRule = { refundBeforeCutoff: true, keepInsideCutoff: true, keepOnNoShow: true };

type Draft = { body: Record<Locale, string>; cutoff: string; depositRule: DepositRule };

const draftFrom = (v: Version | undefined): Draft => ({
  body: Object.fromEntries(LOCALES.map((lang) => [lang, v?.body[lang] ?? ""])) as Record<Locale, string>,
  cutoff: v ? String(v.cutoffHours) : "",
  depositRule: v?.depositRule ?? FIRST_RULE,
});

export function BookingTermsSettings() {
  const t = useTranslations("settings.terms");
  const [published, setPublished] = useState<Version | null>(null);
  const terms = useQuery({
    queryKey: TERMS_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/admin/settings/booking-terms")),
  });

  return (
    <AreaScreen area="bookingTerms">
      {published && (
        <SuccessBox title={t("publishedTitle", { n: published.version })}>
          <p className="text-sm">{t("publishedBody")}</p>
        </SuccessBox>
      )}
      {!terms.data ? (
        <QueryState query={terms} rows={2} />
      ) : (
        <>
          {terms.data.versions.length === 0 ? (
            <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />
          ) : (
            <ul aria-label={t("versions")} className="flex flex-col gap-3">
              {terms.data.versions.map((v) => (
                <VersionRow key={v.id} version={v} />
              ))}
            </ul>
          )}
          <PublishForm latest={terms.data.versions[0]} onPublished={setPublished} />
        </>
      )}
    </AreaScreen>
  );
}

function VersionRow({ version: v }: { version: Version }) {
  const t = useTranslations("settings.terms");
  const locale = useLocale();
  return (
    <li>
      <article className="flex min-w-0 flex-col gap-2 rounded-[var(--radius)] border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="wg-display text-base font-bold">{t("version", { n: v.version })}</h2>
          {v.inForce && (
            <Chip size="sm" variant="soft" color="success">
              {t("inForce")}
            </Chip>
          )}
        </div>
        <p className="text-xs text-muted">{t("published", { time: formatMyt(v.publishedAt, locale) })}</p>
        <p className="text-sm font-medium">
          {t("accepted", {
            bookings: v.bookings,
            customers: v.customers,
            bookingCount: formatCount(v.bookings, locale),
            customerCount: formatCount(v.customers, locale),
          })}
        </p>
        <ul className="flex list-disc flex-col gap-0.5 pl-5 text-sm">
          <li>{t("cutoff", { hours: v.cutoffHours })}</li>
          {RULES.map((rule) => (
            <li key={rule}>{t(`rule.${rule}.${v.depositRule[rule] ? "yes" : "no"}`)}</li>
          ))}
        </ul>
        <p className="text-sm break-words whitespace-pre-line">{localName(v.body, locale)}</p>
      </article>
    </li>
  );
}

// starts from the newest version; publishing is refused if another lands after the one it started from
function PublishForm({ latest, onPublished }: { latest: Version | undefined; onPublished: (v: Version) => void }) {
  const t = useTranslations("settings.terms");
  const tLanguage = useTranslations("language");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(() => draftFrom(latest));
  const [startedFrom, setStartedFrom] = useState(latest?.version ?? null);
  const next = (startedFrom ?? 0) + 1;

  const publish = useSaveWithPassword({
    save: (sent: Draft) =>
      dataOrThrow(
        api.POST("/api/admin/settings/booking-terms", {
          body: {
            replaces: startedFrom,
            body: sent.body,
            cutoffHours: Number(sent.cutoff),
            depositRule: sent.depositRule,
          },
        }),
      ),
    onSaved: (v) => {
      setDraft(draftFrom(v));
      setStartedFrom(v.version);
      onPublished(v);
      void queryClient.invalidateQueries({ queryKey: TERMS_KEY });
    },
    onError: async (error) => {
      if (problemInfo(error).slug !== "conflict") return;
      // the Owner's words stay; the list shows what landed first
      await queryClient.invalidateQueries({ queryKey: TERMS_KEY });
      setStartedFrom(queryClient.getQueryData<Versions>(TERMS_KEY)?.versions[0]?.version ?? null);
    },
  });

  const invalid = problemFields(publish.error, [...LOCALES.map((lang) => `body.${lang}`), "cutoffHours"]);
  // the server only says the text was refused; what was sent says whether it was empty or too long
  const bodyProblem = (lang: Locale) =>
    publish.variables?.body[lang].trim()
      ? t("bodyTooLong", { max: formatCount(TERMS_TEXT_MAX, locale) })
      : t("bodyNeeded");
  const setBody = (lang: Locale, text: string) => setDraft((d) => ({ ...d, body: { ...d.body, [lang]: text } }));
  const setRule = (rule: keyof DepositRule, on: boolean) =>
    setDraft((d) => ({ ...d, depositRule: { ...d.depositRule, [rule]: on } }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    publish.mutate(draft);
  };
  // against the newest version, which is what publishing replaces; long text shows only its start
  const was = draftFrom(latest);
  const clip = (text: string) => (text.trim().length > 48 ? `${text.trim().slice(0, 48)}…` : text.trim());
  const yesNo = (on: boolean) => t(on ? "yes" : "no");
  const changes: Change[] = [
    ...LOCALES.filter((lang) => was.body[lang].trim() !== draft.body[lang].trim()).map((lang) => ({
      key: `body.${lang}`,
      label: t("bodyIn", { language: tLanguage(lang) }),
      from: clip(was.body[lang]),
      to: clip(draft.body[lang]),
    })),
    ...(was.cutoff.trim() !== draft.cutoff.trim()
      ? [{ key: "cutoff", label: t("cutoffLabel"), from: was.cutoff.trim(), to: draft.cutoff.trim() }]
      : []),
    ...RULES.filter((rule) => was.depositRule[rule] !== draft.depositRule[rule]).map((rule) => ({
      key: rule,
      label: t(`ruleLabel.${rule}`),
      from: yesNo(was.depositRule[rule]),
      to: yesNo(draft.depositRule[rule]),
    })),
  ];

  return (
    <form
      aria-label={t("newTitle")}
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-4 border-t border-separator pt-4"
    >
      <div className="flex flex-col gap-1">
        <h2 className="wg-display text-lg font-bold">{t("newTitle")}</h2>
        <p className="text-sm text-muted">{t(latest ? "newLead" : "firstLead")}</p>
      </div>
      <HeldWhile saving={publish.isPending}>
        {LOCALES.map((lang) => (
          <TextField
            key={lang}
            value={draft.body[lang]}
            onChange={(text) => setBody(lang, text)}
            isInvalid={invalid.includes(`body.${lang}`)}
          >
            <Label>{t("bodyIn", { language: tLanguage(lang) })}</Label>
            <TextArea rows={4} lang={lang} maxLength={TERMS_TEXT_MAX} />
            <FieldError>{bodyProblem(lang)}</FieldError>
          </TextField>
        ))}
        <TextField
          value={draft.cutoff}
          onChange={(cutoff) => setDraft((d) => ({ ...d, cutoff }))}
          isInvalid={invalid.includes("cutoffHours")}
          className="max-w-xs"
        >
          <Label>{t("cutoffLabel")}</Label>
          <Input type="number" inputMode="numeric" min={1} max={168} step={1} />
          <Description>{t("cutoffHint")}</Description>
          <FieldError>{t("cutoffHint")}</FieldError>
        </TextField>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t("depositRule")}</legend>
          {RULES.map((rule) => (
            <Checkbox key={rule} isSelected={draft.depositRule[rule]} onChange={(on) => setRule(rule, on)}>
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <Label>{t(`ruleLabel.${rule}`)}</Label>
              </Checkbox.Content>
            </Checkbox>
          ))}
        </fieldset>
      </HeldWhile>
      <PasswordSave saving={publish} messages="settings.terms" label={t("publish", { n: next })} changes={changes} />
    </form>
  );
}
