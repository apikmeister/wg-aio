"use client";

import { useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Button, Input, Label, TextField } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { PhotoSlot } from "@/components/public/photo-slot";
import { loanSen, monthlySen } from "@/lib/car-finance";
import type { Finance } from "@/lib/car-finance";
import { localName } from "@/lib/club";
import { formatCount, formatPrice, intlLocale } from "@/lib/format";
import type { PublicListing } from "@/lib/public-site";

// swipe on a phone, arrows and thumbnails elsewhere
export function CarGallery({ car }: { car: PublicListing }) {
  const t = useTranslations("public.showroom");
  const strip = useRef<HTMLUListElement>(null);
  const [at, setAt] = useState(0);
  const photos = car.photos;

  if (photos.length === 0) {
    return <PhotoSlot slim what={t("photoToCome")} className="rounded-[var(--radius)]" />;
  }

  const go = (i: number) => {
    const el = strip.current;
    if (!el) return;
    const next = Math.max(0, Math.min(photos.length - 1, i));
    el.scrollTo?.({ left: next * el.clientWidth, behavior: "smooth" });
    setAt(next);
  };

  return (
    <section aria-label={t("photos")} className="flex flex-col gap-2">
      <div className="relative">
        <ul
          ref={strip}
          className="flex snap-x snap-mandatory overflow-x-auto rounded-[var(--radius)] [scrollbar-width:none]"
          onScroll={(e) => {
            const el = e.currentTarget;
            setAt(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)));
          }}
        >
          {photos.map((p, i) => (
            <li key={p.id} className="w-full shrink-0 snap-center">
              {/* eslint-disable-next-line @next/next/no-img-element -- a lasting path here that redirects to a short-lived link */}
              <img
                src={p.url}
                alt={t("photo", { n: i + 1, total: photos.length })}
                loading={i === 0 ? "eager" : "lazy"}
                className="aspect-[4/3] w-full object-cover"
              />
            </li>
          ))}
        </ul>
        {photos.length > 1 && (
          <>
            <span className="absolute bottom-2 left-2 rounded-full bg-black/60 px-2 py-0.5 text-xs text-white tabular-nums">
              {at + 1} / {photos.length}
            </span>
            <div className="absolute inset-y-0 right-2 left-2 hidden items-center justify-between md:flex">
              <Button
                isIconOnly
                size="sm"
                variant="secondary"
                aria-label={t("prevPhoto")}
                isDisabled={at === 0}
                onPress={() => go(at - 1)}
              >
                ‹
              </Button>
              <Button
                isIconOnly
                size="sm"
                variant="secondary"
                aria-label={t("nextPhoto")}
                isDisabled={at === photos.length - 1}
                onPress={() => go(at + 1)}
              >
                ›
              </Button>
            </div>
          </>
        )}
      </div>
      {photos.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {photos.map((p, i) => (
            <button
              key={p.id}
              type="button"
              aria-label={t("photo", { n: i + 1, total: photos.length })}
              aria-current={i === at}
              onClick={() => go(i)}
              className={`w-16 shrink-0 overflow-hidden rounded-md ring-offset-2 ring-offset-background ${i === at ? "ring-2 ring-foreground" : "opacity-70"}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
              <img src={p.url} alt="" loading="lazy" className="aspect-[4/3] w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

const percent = (bp: number, locale: string) =>
  new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 2 }).format(bp / 100);

// what a month might cost, from the showroom's starting point; buyers can change it
export function MonthlyEstimate({ car }: { car: PublicListing }) {
  const t = useTranslations("public.showroom");
  const locale = useLocale();
  const panel = useId();
  const [open, setOpen] = useState(false);
  const [finance, setFinance] = useState<Finance>(car.finance);
  const [rate, setRate] = useState(percent(car.finance.rateBp, "en"));
  const set = (patch: Partial<Finance>) => setFinance((f) => ({ ...f, ...patch }));
  const amount = formatPrice(monthlySen(car.priceSen, finance), locale);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col text-sm">
        <p className="font-semibold">{t("monthly", { amount })}</p>
        <p className="flex flex-wrap items-center gap-x-2 text-muted">
          {t("monthlyTerms", { years: finance.years, down: finance.downPct, rate: percent(finance.rateBp, locale) })}
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panel}
            onClick={() => setOpen((o) => !o)}
            className="font-semibold text-foreground underline underline-offset-4 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
          >
            {open ? t("done") : t("changeEstimate")}
          </button>
        </p>
      </div>
      {open && (
        <div id={panel} className="flex flex-col gap-4 rounded-[var(--radius)] bg-default p-4">
          <p className="text-sm font-semibold">{t("estimateTitle")}</p>
          <Slider
            label={t("downPayment")}
            value={finance.downPct}
            min={0}
            max={90}
            step={5}
            shown={`${finance.downPct}%`}
            onChange={(downPct) => set({ downPct })}
          />
          <Slider
            label={t("loanPeriod")}
            value={finance.years}
            min={1}
            max={9}
            step={1}
            shown={t("years", { years: finance.years })}
            onChange={(years) => set({ years })}
          />
          <TextField
            value={rate}
            onChange={(text) => {
              setRate(text);
              const n = Number(text.replace(",", "."));
              if (text.trim() !== "" && Number.isFinite(n) && n >= 0 && n <= 30) set({ rateBp: Math.round(n * 100) });
            }}
            className="flex flex-col gap-1"
          >
            <Label>{t("rate")}</Label>
            <Input inputMode="decimal" autoComplete="off" className="max-w-32" />
          </TextField>
          <p className="text-sm">
            <span className="font-semibold">{t("monthly", { amount })}</span>
            <span className="block text-muted">
              {t("loanAmount", { amount: formatPrice(loanSen(car.priceSen, finance.downPct), locale) })}
            </span>
          </p>
          <p className="text-xs text-pretty text-muted">{t("estimateNote")}</p>
        </div>
      )}
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  shown,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  shown: string;
  onChange: (value: number) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <label htmlFor={id}>{label}</label>
        <output htmlFor={id} className="font-semibold tabular-nums">
          {shown}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={shown}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-11 w-full accent-[var(--foreground)]"
      />
    </div>
  );
}

// what a buyer checks first; the spec list below leaves these out
const KEY_FACTS = ["mileage", "engine", "gearbox", "fuel"] as const;

export function KeyFacts({ car }: { car: PublicListing }) {
  const tCar = useTranslations("car");
  const rows = useSpecRows()(car);
  const facts = KEY_FACTS.flatMap((key) => {
    const value = rows.find((r) => r.label === tCar(key))?.value ?? null;
    return value === null ? [] : [[tCar(key), value] as const];
  });
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {facts.map(([label, value]) => (
        <div key={label} className="flex min-w-0 flex-col rounded-[var(--radius)] border border-border px-3 py-2">
          <dt className="text-xs text-muted">{label}</dt>
          <dd className="font-semibold break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export const SPEC_GROUPS = ["car", "engine", "body", "history"] as const;
export type SpecRow = { group: (typeof SPEC_GROUPS)[number]; label: string; value: ReactNode | null };

// every spec row in the same order for any car, null where it isn't given
export function useSpecRows() {
  const tCar = useTranslations("car");
  const locale = useLocale();
  const n = (v: number) => formatCount(v, locale);
  const given = (v: ReactNode | null | undefined) => (v === null || v === undefined || v === "" || v === 0 ? null : v);
  return (car: PublicListing): SpecRow[] => {
    const s = car.specs;
    const gearbox =
      s.gears === null
        ? tCar(`gearboxes.${car.transmission}`)
        : tCar("gears", { gearbox: tCar(`gearboxes.${car.transmission}`), gears: s.gears });
    const country = s.importCountry
      ? new Intl.DisplayNames([intlLocale(locale)], { type: "region" }).of(s.importCountry)
      : null;
    const warranty = s.warrantyUntil
      ? tCar("warrantyUntil", {
          date: new Intl.DateTimeFormat(intlLocale(locale), { month: "short", year: "numeric" }).format(
            new Date(`${s.warrantyUntil}T00:00:00`),
          ),
        })
      : null;
    const rows: [SpecRow["group"], string, ReactNode | null | undefined][] = [
      ["car", tCar("make"), car.make],
      ["car", tCar("model"), car.model],
      ["car", tCar("variant"), s.variant],
      ["car", tCar("yearMade"), car.year],
      ["car", tCar("registered"), s.registeredYear],
      ["car", tCar("condition"), tCar(`conditions.${s.condition}`)],
      ["car", tCar("importCountry"), country],
      ["car", tCar("auctionGrade"), s.auctionGrade],
      ["engine", tCar("engine"), s.engineCc && tCar("cc", { cc: n(s.engineCc) })],
      ["engine", tCar("power"), s.powerHp && tCar("hp", { hp: n(s.powerHp) })],
      ["engine", tCar("fuel"), s.fuel && tCar(`fuels.${s.fuel}`)],
      ["engine", tCar("gearbox"), gearbox],
      ["engine", tCar("drive"), s.drive && tCar(`drives.${s.drive}`)],
      ["body", tCar("body"), tCar(`bodies.${car.body}`)],
      ["body", tCar("colour"), car.colour],
      ["body", tCar("seats"), s.seats],
      ["body", tCar("doors"), s.doors],
      ["history", tCar("mileage"), tCar("km", { km: n(car.mileageKm) })],
      ["history", tCar("owners"), s.owners === null ? null : s.owners === 0 ? tCar("noOwners") : s.owners],
      ["history", tCar("serviceHistory"), s.serviceHistory && tCar(`serviceHistories.${s.serviceHistory}`)],
      ["history", tCar("warranty"), warranty],
    ];
    return rows.map(([group, label, value]) => ({ group, label, value: given(value) }));
  };
}

function useSpecGroups(car: PublicListing) {
  const t = useTranslations("public.showroom");
  const tCar = useTranslations("car");
  const above = new Set<string>(KEY_FACTS.map((key) => tCar(key)));
  const rows = useSpecRows()(car).filter((r) => r.value !== null && !above.has(r.label));
  return SPEC_GROUPS.map((g) => ({
    name: t(`groups.${g}`),
    rows: rows.filter((r) => r.group === g).map((r): [string, ReactNode] => [r.label, r.value]),
  })).filter((g) => g.rows.length > 0);
}

export function CarSpecs({ car }: { car: PublicListing }) {
  const t = useTranslations("public.showroom");
  const groups = useSpecGroups(car);
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-lg font-semibold">
        {t("specs")}
      </h2>
      {groups.map((g) => (
        <div key={g.name} className="flex flex-col gap-1.5">
          <h3 className="text-xs font-semibold text-muted">{g.name}</h3>
          <dl className="divide-y divide-separator rounded-[var(--radius)] border border-border">
            {g.rows.map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-4 px-3 py-2 text-sm">
                <dt className="text-muted">{label}</dt>
                <dd className="text-right font-medium break-words">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </section>
  );
}

const FIRST_FEATURES = 8;

export function CarFeatures({ car }: { car: PublicListing }) {
  const t = useTranslations("public.showroom");
  const tCar = useTranslations("car");
  const locale = useLocale();
  const id = useId();
  const [all, setAll] = useState(false);
  const names = car.specs.features.map((f) => tCar(`featureNames.${f}`));
  const other = car.specs.featuresOther && localName(car.specs.featuresOther, locale);
  if (names.length === 0 && !other) return null;
  const shown = all ? names : names.slice(0, FIRST_FEATURES);

  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-lg font-semibold">
        {t("featuresTitle")}
      </h2>
      {shown.length > 0 && (
        <ul className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
          {shown.map((name) => (
            <li key={name} className="flex items-start gap-2">
              <svg aria-hidden viewBox="0 0 16 16" className="mt-0.5 size-4 shrink-0 text-success">
                <path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              {name}
            </li>
          ))}
        </ul>
      )}
      {names.length > FIRST_FEATURES && (
        <button
          type="button"
          onClick={() => setAll((a) => !a)}
          className="self-start text-sm font-semibold underline underline-offset-4 pointer-coarse:min-h-11"
        >
          {all ? t("fewerFeatures") : t("showAllFeatures", { count: names.length })}
        </button>
      )}
      {other && (
        <p className="text-sm text-pretty">
          <span className="text-muted">{tCar("featuresOther")}: </span>
          {other}
        </p>
      )}
    </section>
  );
}

export function AboutCar({ car }: { car: PublicListing }) {
  const t = useTranslations("public.showroom");
  const locale = useLocale();
  const id = useId();
  const text = localName(car.description, locale);
  if (!text) return null;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="text-lg font-semibold">
        {t("about")}
      </h2>
      <p className="text-sm text-pretty whitespace-pre-line">{text}</p>
    </section>
  );
}
