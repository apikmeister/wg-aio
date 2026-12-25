"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { Button, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { marker } from "@/components/marker";
import { ProblemState } from "@/components/problem-state";
import { CarCard } from "@/components/public/car-card";
import { HomeSection } from "@/components/public/home-section";
import { EmptyState } from "@/components/states";
import type { Loaded, PublicListing, PublicListings } from "@/lib/public-site";

type Filter = PublicListing["status"] | "all";
const FILTERS: Filter[] = ["available", "reserved", "sold", "all"];
const FIRST = 3;

export function Showroom({ listings }: { listings: Loaded<PublicListings> }) {
  const t = useTranslations("public.showroom");
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("available");
  const [all, setAll] = useState(false);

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
          <ul
            aria-label={t("cars")}
            className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 py-1 pb-3 md:-mx-6 md:scroll-px-6 md:px-6 lg:mx-0 lg:grid lg:grid-cols-3 lg:overflow-visible lg:px-0"
          >
            {shown.map((car) => (
              <li key={car.id} className="w-[84%] shrink-0 snap-start sm:w-[46%] lg:w-auto">
                <CarCard car={car} />
              </li>
            ))}
          </ul>
          {!all && matching.length > FIRST && (
            <Button variant="outline" className="min-h-11 self-start" onPress={() => setAll(true)}>
              {t("showAll", { count: matching.length })}
            </Button>
          )}
        </>
      );
  }

  return (
    <HomeSection
      id="showroom"
      name={t("title")}
      title={t.rich("heading", marker)}
      lead={
        <div className="text-sm text-pretty text-muted">
          <p>{t("who")}</p>
          <p>{t("buyers")}</p>
        </div>
      }
    >
      <div className="flex flex-col gap-6">
        <ToggleButtonGroup
          aria-label={t("status")}
          selectionMode="single"
          disallowEmptySelection
          size="sm"
          className="self-start [&_button]:min-w-11"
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
        {body}
      </div>
    </HomeSection>
  );
}
