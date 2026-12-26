"use client";

import { createContext, useContext, useEffect, useId, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Checkbox, Label, Switch } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { CAR_FEATURES } from "@wg/contract/client";
import { BackLink } from "@/components/back-link";
import { ProblemState } from "@/components/problem-state";
import { CarCard, CarTitle } from "@/components/public/car-card";
import { SPEC_GROUPS, useSpecRows } from "@/components/public/car-details";
import { CarPhoto, StatusDot } from "@/components/public/listing";
import { EmptyState, PageSkeleton } from "@/components/states";
import { monthlySen } from "@/lib/car-finance";
import { formatCount, formatPrice } from "@/lib/format";
import { CARS_HREF, listingHref, wasPriceSen } from "@/lib/public-site";
import type { Loaded, PublicListing, PublicListings } from "@/lib/public-site";
import { COMPARE_MAX, useSavedCars } from "@/lib/saved-cars";

const noSubscription = () => () => {};

// the cars a buyer hearted on this phone, and up to three of them side by side
export function SavedCars({ listings, now }: { listings: Loaded<PublicListings>; now: string | null }) {
  const t = useTranslations("public.showroom");
  const router = useRouter();
  const { saved, keepOnly } = useSavedCars();
  // the shortlist is only known in the browser
  const ready = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
  const [picked, setPicked] = useState<string[] | null>(null);
  const all = listings.data?.listings;
  const cars = all ? saved.flatMap((id) => all.filter((c) => c.id === id)) : [];

  // a car taken off the site drops off the shortlist too
  const gone = all !== undefined && cars.length < saved.length;
  const onSite = all?.map((c) => c.id);
  useEffect(() => {
    if (gone && onSite) keepOnly(onSite);
  });

  let body: ReactNode;
  if (!all) {
    body = <ProblemState error={listings.problem} onRetry={() => router.refresh()} />;
  } else if (!ready) {
    body = <PageSkeleton label={t("savedTitle")} />;
  } else if (cars.length === 0) {
    body = (
      <EmptyState
        title={t("savedEmptyTitle")}
        body={t("savedEmptyBody")}
        action={
          <Link href={CARS_HREF} className={`${buttonVariants({ variant: "outline" })} mt-2 min-h-11`}>
            {t("seeAll")}
          </Link>
        }
      />
    );
  } else {
    const chosen = (picked ?? cars.slice(0, COMPARE_MAX).map((c) => c.id)).filter((id) =>
      cars.some((c) => c.id === id),
    );
    const compared = cars.filter((c) => chosen.includes(c.id));
    const pick = (id: string, on: boolean) => setPicked(on ? [...chosen, id] : chosen.filter((v) => v !== id));
    body = (
      <>
        {cars.length > 1 && <Compare cars={compared} now={now} canPickMore={cars.length > COMPARE_MAX} />}
        <section aria-labelledby="saved-list" className="flex flex-col gap-3">
          <h2 id="saved-list" className="text-lg font-semibold">
            {t("yourSaved", { count: cars.length })}
          </h2>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {cars.map((car) => (
              <li key={car.id} className="flex flex-col gap-2">
                <CarCard car={car} now={now} />
                {cars.length > 1 && (
                  <Checkbox
                    isSelected={chosen.includes(car.id)}
                    isDisabled={!chosen.includes(car.id) && chosen.length >= COMPARE_MAX}
                    onChange={(on) => pick(car.id, on)}
                    className="min-h-11 px-1"
                  >
                    <Checkbox.Content>
                      <Checkbox.Control>
                        <Checkbox.Indicator />
                      </Checkbox.Control>
                      <Label>{t("compareThis", { car: car.title })}</Label>
                    </Checkbox.Content>
                  </Checkbox>
                )}
              </li>
            ))}
          </ul>
        </section>
      </>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <BackLink href={CARS_HREF}>{t("allCars")}</BackLink>
      <div className="flex max-w-2xl flex-col gap-2">
        <h1 className="wg-display text-3xl font-semibold text-balance md:text-4xl">{t("savedTitle")}</h1>
        <p className="text-sm text-pretty text-muted">{t("savedLead")}</p>
      </div>
      {body}
    </div>
  );
}

function Compare({ cars, now, canPickMore }: { cars: PublicListing[]; now: string | null; canPickMore: boolean }) {
  const t = useTranslations("public.showroom");
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id={id} className="text-lg font-semibold">
          {t("compareTitle")}
        </h2>
        <p className="text-sm text-muted">
          {cars.length < 2 ? t("compareOneMore") : canPickMore ? t("comparePick") : t("compareLead")}
        </p>
      </div>
      {cars.length > 1 && <CompareTable cars={cars} now={now} />}
    </section>
  );
}

const lowestAt = (values: (number | null)[]) => {
  const given = values.filter((v): v is number => v !== null);
  if (given.length < 2 || new Set(given).size === 1) return -1;
  return values.indexOf(Math.min(...given));
};

const differ = (cells: ReactNode[]) => new Set(cells.map((c) => c ?? null)).size > 1;
const onPhone = () => !window.matchMedia?.("(min-width: 768px)").matches;

function CompareTable({ cars, now }: { cars: PublicListing[]; now: string | null }) {
  const t = useTranslations("public.showroom");
  const tCar = useTranslations("car");
  const locale = useLocale();
  const specRows = useSpecRows();
  // three screens of rows on a phone, so it starts with the ones that matter
  const [onlyDifferent, setOnlyDifferent] = useState(onPhone);
  const lists = cars.map(specRows);
  // the title already names these
  const named = new Set([tCar("make"), tCar("model"), tCar("variant"), tCar("mileage")]);
  const forSale = (c: PublicListing) => c.status !== "sold";
  const cheapest = lowestAt(cars.map((c) => (forSale(c) ? c.priceSen : null)));
  const leastDriven = lowestAt(cars.map((c) => c.mileageKm));
  const features = CAR_FEATURES.filter((f) => {
    const has = cars.filter((c) => c.specs.features.includes(f)).length;
    return has > 0 && (!onlyDifferent || has < cars.length);
  });
  const n = cars.length;
  const tableId = useId();
  const colId = (car: string) => `${tableId}-${car}`;

  return (
    <div className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-3 md:p-4">
      <Switch isSelected={onlyDifferent} onChange={setOnlyDifferent} className="min-h-11 self-start">
        <Switch.Content>
          <Switch.Control>
            <Switch.Thumb />
          </Switch.Control>
          <Label>{t("onlyDifferent")}</Label>
        </Switch.Content>
      </Switch>
      <table className="w-full table-fixed border-collapse text-left">
        <caption className="sr-only">{t("compareTitle")}</caption>
        <thead>
          <tr>
            <td className="hidden md:table-cell md:w-40" />
            {cars.map((c) => (
              <td key={c.id} className="px-1.5 pb-1.5 align-top md:px-2">
                <div className="flex flex-col gap-1.5">
                  <CarPhoto
                    car={c}
                    alt=""
                    className="rounded-lg"
                    fallback={<div className="aspect-[4/3] w-full rounded-lg bg-default" />}
                  />
                  <StatusDot status={c.status} />
                </div>
              </td>
            ))}
          </tr>
          {/* the names stay in view under the site header while the rows scroll */}
          <tr>
            <td className="sticky top-16 z-10 hidden bg-surface md:table-cell" />
            {cars.map((c) => (
              <th
                key={c.id}
                id={colId(c.id)}
                scope="col"
                className="sticky top-16 z-10 bg-surface px-1.5 align-top font-normal shadow-[0_1px_0_var(--separator)] md:px-2"
              >
                <Link
                  href={listingHref(c.id)}
                  className="flex min-h-11 py-2 text-sm leading-snug font-semibold underline-offset-4 hover:underline"
                >
                  <span className="min-w-0">
                    <CarTitle title={c.title} />
                  </span>
                </Link>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <Row label={t("price")} n={n}>
            {cars.map((c, i) => {
              const was = wasPriceSen(c, now);
              return (
                <Cell key={c.id} col={colId(c.id)} best={i === cheapest}>
                  {formatPrice(c.priceSen, locale)}
                  {was !== null && (
                    <s className="block text-xs font-normal text-muted">
                      <span className="sr-only">{t("wasPrice")} </span>
                      {formatPrice(was, locale)}
                    </s>
                  )}
                </Cell>
              );
            })}
          </Row>
          <Row label={t("estimateTitle")} n={n}>
            {cars.map((c) => (
              <Cell key={c.id} col={colId(c.id)}>
                {forSale(c) ? formatPrice(monthlySen(c.priceSen, c.finance), locale) : null}
              </Cell>
            ))}
          </Row>
          <Row label={tCar("mileage")} n={n}>
            {cars.map((c, i) => (
              <Cell key={c.id} col={colId(c.id)} best={i === leastDriven}>
                {tCar("km", { km: formatCount(c.mileageKm, locale) })}
              </Cell>
            ))}
          </Row>
        </tbody>
        {SPEC_GROUPS.map((g) => {
          const rows = lists[0]!
            .map((r, i) => ({ label: r.label, group: r.group, cells: lists.map((l) => l[i]!.value) }))
            .filter(
              (r) =>
                r.group === g &&
                !named.has(r.label) &&
                (onlyDifferent ? differ(r.cells) : r.cells.some((v) => v !== null)),
            );
          if (rows.length === 0) return null;
          return (
            <tbody key={g}>
              <GroupRow n={n}>{t(`groups.${g}`)}</GroupRow>
              {rows.map((r) => (
                <Row key={r.label} label={r.label} n={n}>
                  {r.cells.map((v, i) => (
                    <Cell key={cars[i]!.id} col={colId(cars[i]!.id)}>
                      {v}
                    </Cell>
                  ))}
                </Row>
              ))}
            </tbody>
          );
        })}
        {features.length > 0 && (
          <tbody>
            <GroupRow n={n}>{t("featuresTitle")}</GroupRow>
            {features.map((f) => (
              <Row key={f} label={tCar(`featureNames.${f}`)} n={n}>
                {cars.map((c) => (
                  <Cell key={c.id} col={colId(c.id)} none={t("no")}>
                    {c.specs.features.includes(f) ? <Yes /> : null}
                  </Cell>
                ))}
              </Row>
            ))}
          </tbody>
        )}
      </table>
    </div>
  );
}

function GroupRow({ n, children }: { n: number; children: ReactNode }) {
  return (
    <tr>
      {/* no label column on a phone, so one cell fewer to span */}
      <th scope="colgroup" colSpan={n} className="px-1.5 pt-5 pb-1 text-xs font-semibold text-muted md:hidden">
        {children}
      </th>
      <th scope="colgroup" colSpan={n + 1} className="hidden pt-5 pb-1 text-xs font-semibold text-muted md:table-cell">
        {children}
      </th>
    </tr>
  );
}

const RowHeaders = createContext("");

// on a phone the label sits on its own line above the values, so three cars still fit across
function Row({ label, n, children }: { label: string; n: number; children: ReactNode }) {
  const id = useId();
  return (
    <RowHeaders.Provider value={`${id}-phone ${id}-row`}>
      <tr className="md:hidden">
        <th id={`${id}-phone`} colSpan={n} className="px-1.5 pt-2.5 text-xs font-normal text-muted">
          {label}
        </th>
      </tr>
      <tr className="border-b border-separator">
        <th
          id={`${id}-row`}
          scope="row"
          className="hidden text-sm font-normal text-muted md:table-cell md:py-2.5 md:pr-4 md:align-top"
        >
          {label}
        </th>
        {children}
      </tr>
    </RowHeaders.Provider>
  );
}

function Cell({
  col,
  best = false,
  none,
  children,
}: {
  col: string;
  best?: boolean;
  none?: string;
  children: ReactNode;
}) {
  const t = useTranslations("public.showroom");
  const row = useContext(RowHeaders);
  const empty = children === null || children === undefined;
  return (
    <td
      headers={`${row} ${col}`}
      className="px-1.5 pt-0.5 pb-2.5 align-top text-sm font-medium break-words tabular-nums md:px-2 md:py-2.5"
    >
      {empty ? (
        <>
          <span aria-hidden className="text-muted">
            —
          </span>
          <span className="sr-only">{none ?? t("notGiven")}</span>
        </>
      ) : (
        children
      )}
      {best && (
        <span className="mt-1 block w-fit rounded-full bg-success-soft px-2 py-0.5 text-xs font-semibold text-success-soft-foreground">
          {t("lowest")}
        </span>
      )}
    </td>
  );
}

function Yes() {
  const t = useTranslations("public.showroom");
  return (
    <>
      <svg aria-hidden viewBox="0 0 16 16" className="size-4 text-success">
        <path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <span className="sr-only">{t("yes")}</span>
    </>
  );
}
