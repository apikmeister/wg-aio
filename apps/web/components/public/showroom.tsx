"use client";

import { useId, useState } from "react";
import type { ReactNode } from "react";
import { Button, Drawer, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CarPhoto, ListingDetails, StatusDot } from "@/components/public/listing";
import { ProblemState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { formatCount, formatPrice } from "@/lib/format";
import { listingHref } from "@/lib/public-site";
import type { Loaded, PublicListing, PublicListings } from "@/lib/public-site";

type Filter = PublicListing["status"] | "all";
const FILTERS: Filter[] = ["available", "reserved", "sold", "all"];
const FIRST = 3;

// the Showroom band, dark in both modes
export function Showroom({ listings, rootOrigin }: { listings: Loaded<PublicListings>; rootOrigin: string }) {
  const t = useTranslations("public.showroom");
  const router = useRouter();
  const id = useId();
  const [filter, setFilter] = useState<Filter>("available");
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<PublicListing | null>(null);

  let body: ReactNode;
  if (listings.data === undefined) {
    body = <ProblemState error={listings.problem} onRetry={() => router.refresh()} />;
  } else {
    const matching = listings.data.listings.filter((l) => filter === "all" || l.status === filter);
    const shown = all ? matching : matching.slice(0, FIRST);
    body =
      matching.length === 0 ? (
        <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />
      ) : (
        <>
          <ul aria-label={t("cars")} className="grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((car) => (
              <li key={car.id}>
                <CarCard car={car} onOpen={() => setOpen(car)} />
              </li>
            ))}
          </ul>
          {!all && matching.length > FIRST && (
            <Button variant="outline" className="self-start" onPress={() => setAll(true)}>
              {t("showAll", { count: matching.length })}
            </Button>
          )}
        </>
      );
  }

  return (
    <section
      id="showroom"
      aria-labelledby={id}
      className="dark wg-dark scroll-mt-16 border-t border-white/10 bg-surface text-foreground"
    >
      <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-16 md:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 id={id} className="wg-display text-3xl font-semibold">
              {t("title")}
            </h2>
            <p className="mt-2 text-sm text-muted">{t("who")}</p>
          </div>
          <ToggleButtonGroup
            aria-label={t("status")}
            selectionMode="single"
            disallowEmptySelection
            size="sm"
            selectedKeys={[filter]}
            onSelectionChange={(keys) => {
              const [picked] = keys;
              if (FILTERS.includes(picked as Filter)) {
                setFilter(picked as Filter);
                setAll(false);
              }
            }}
          >
            {FILTERS.map((f) => (
              <ToggleButton key={f} id={f}>
                {t(`statuses.${f}`)}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        </div>
        {body}
      </div>
      {open && <CarDrawer car={open} rootOrigin={rootOrigin} onClose={() => setOpen(null)} />}
    </section>
  );
}

function CarCard({ car, onOpen }: { car: PublicListing; onOpen: () => void }) {
  const t = useTranslations("public.showroom");
  const locale = useLocale();
  return (
    <button type="button" onClick={onOpen} className="group flex w-full flex-col text-left">
      <CarPhoto car={car} alt="" blank="bg-white/[0.05]" />
      <span className="mt-3 flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block font-medium">{car.title}</span>
          <span className="block text-sm text-muted">{t("km", { km: formatCount(car.mileageKm, locale) })}</span>
        </span>
        <StatusDot status={car.status} />
      </span>
      <span
        className={`wg-display mt-2 text-xl font-semibold tabular-nums ${car.status === "sold" ? "text-muted" : ""}`}
      >
        {formatPrice(car.priceSen, locale)}
      </span>
    </button>
  );
}

function CarDrawer({ car, rootOrigin, onClose }: { car: PublicListing; rootOrigin: string; onClose: () => void }) {
  const t = useTranslations("public.showroom");
  return (
    <Drawer.Backdrop isOpen onOpenChange={(isOpen) => !isOpen && onClose()}>
      <Drawer.Content placement="right">
        <Drawer.Dialog className="w-full sm:max-w-md">
          <Drawer.CloseTrigger aria-label={t("close")} />
          <Drawer.Header className="flex flex-col items-start gap-2">
            <StatusDot status={car.status} />
            <Drawer.Heading className="wg-display text-2xl font-semibold text-balance">{car.title}</Drawer.Heading>
            <Link href={listingHref(car.id)} className="text-sm text-muted underline underline-offset-4">
              {t("link")}
            </Link>
          </Drawer.Header>
          <Drawer.Body className="flex flex-col gap-4 pb-6">
            <ListingDetails car={car} rootOrigin={rootOrigin} />
          </Drawer.Body>
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
}
