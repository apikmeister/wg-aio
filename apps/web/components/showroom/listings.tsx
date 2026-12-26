"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, Chip, Dropdown, Label, ListBox, SearchField, Select } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { PhotoUpload } from "@/components/photo-upload";
import { QueryState, ScreenProblem } from "@/components/problem-state";
import { StatusTabs } from "@/components/status-tabs";
import { Done, EmptyState } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { formatCount, formatDay, formatRm } from "@/lib/format";
import { LISTING_ORDER, LISTING_SORTS, matchesListing } from "@/lib/listing-sort";
import type { ListingSort } from "@/lib/listing-sort";
import { LISTINGS_KEY, listingTitle } from "@/lib/showroom";
import type { AdminListing, ListingStatus } from "@/lib/showroom";
import { ListingForm } from "./listing-form";

const TONE: Record<ListingStatus, "default" | "accent" | "success" | "warning"> = {
  draft: "default",
  available: "success",
  reserved: "warning",
  sold: "default",
};

export function ListingsScreen() {
  const t = useTranslations("showroom.listings");
  const tNav = useTranslations("nav");
  const [adding, setAdding] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const listings = useQuery({
    queryKey: LISTINGS_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/admin/showroom/listings")),
  });

  let body;
  if (!listings.data) {
    body = <QueryState query={listings} rows={3} />;
  } else if (listings.data.listings.length === 0) {
    body = <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />;
  } else {
    body = <ByStatus listings={listings.data.listings} />;
  }

  return (
    <div className="flex w-full flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
          <p className="text-sm text-muted">{t("lead")}</p>
          {/* the Owner's sidebar has only Listings, so the rest of the Showroom starts here */}
          <nav
            aria-label={tNav("showroom")}
            className="flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold *:inline-flex *:items-center pointer-coarse:*:min-h-11"
          >
            <Link href="/showroom/enquiries" className="underline-offset-4 hover:underline">
              {tNav("enquiries")}
            </Link>
            <Link href="/showroom/sell" className="underline-offset-4 hover:underline">
              {tNav("recordSale")}
            </Link>
          </nav>
        </div>
        {listings.data && !adding && (
          <Button
            variant="primary"
            onPress={() => {
              setDone(null);
              setAdding(true);
            }}
          >
            {t("add")}
          </Button>
        )}
      </div>
      {done && <Done>{done}</Done>}
      {adding && (
        <ListingForm
          onCancel={() => setAdding(false)}
          onDone={(message) => {
            setAdding(false);
            setDone(message);
          }}
        />
      )}
      {body}
    </div>
  );
}

// cars for sale first, sold ones last
const STATUS_ORDER: ListingStatus[] = ["available", "reserved", "draft", "sold"];

function ByStatus({ listings }: { listings: AdminListing[] }) {
  const t = useTranslations("showroom.listings");
  const [typed, setTyped] = useState("");
  const [sort, setSort] = useState<ListingSort>("cheapest");
  const q = typed.trim();
  const found = listings.filter((l) => matchesListing(l, q)).sort(LISTING_ORDER[sort]);
  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <SearchField value={typed} onChange={setTyped} className="w-full sm:max-w-sm">
          <Label>{t("search")}</Label>
          <SearchField.Group>
            <SearchField.SearchIcon />
            <SearchField.Input autoComplete="off" />
            <SearchField.ClearButton />
          </SearchField.Group>
        </SearchField>
        <Select
          className="w-full sm:w-52"
          value={sort}
          onChange={(key) => {
            const picked = LISTING_SORTS.find((s) => s === key);
            if (picked) setSort(picked);
          }}
        >
          <Label>{t("sort")}</Label>
          <Select.Trigger>
            <Select.Value />
            <Select.Indicator />
          </Select.Trigger>
          <Select.Popover>
            <ListBox>
              {LISTING_SORTS.map((s) => (
                <ListBox.Item key={s} id={s} textValue={t(`sorts.${s}`)}>
                  {t(`sorts.${s}`)}
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              ))}
            </ListBox>
          </Select.Popover>
        </Select>
      </div>
      <StatusTabs
        label={t("status")}
        allLabel={t("all")}
        statuses={STATUS_ORDER}
        labelOf={(s) => t(`statuses.${s}`)}
        items={found}
        statusOf={(l) => l.status}
      >
        {(shown) =>
          shown.length === 0 && q ? (
            <EmptyState title={t("noMatch")} body={t("noMatchBody", { q })} />
          ) : (
            <div className="@container">
              <ul
                aria-label={t("title")}
                className="flex flex-col gap-3 @4xl:gap-0 @4xl:divide-y @4xl:divide-separator @4xl:rounded-[var(--radius)] @4xl:border @4xl:border-border @4xl:bg-surface"
              >
                {STATUS_ORDER.flatMap((s) => shown.filter((l) => l.status === s)).map((l) => (
                  <li key={l.id}>
                    <ListingCard listing={l} />
                  </li>
                ))}
              </ul>
            </div>
          )
        }
      </StatusTabs>
    </>
  );
}

function ListingCard({ listing }: { listing: AdminListing }) {
  const t = useTranslations("showroom.listings");
  const tCar = useTranslations("car");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const move = useMutation({
    mutationFn: (status: Move) =>
      dataOrThrow(
        api.POST("/api/admin/showroom/listings/{id}/status", {
          params: { path: { id: listing.id } },
          body: { status },
        }),
      ),
    onSuccess: (moved) => setDone(t("moved", { status: t(`statuses.${moved.status}`) })),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: LISTINGS_KEY }),
  });
  const moveTo = (status: Move) => {
    setDone(null);
    move.mutate(status);
  };
  // selling leads, or putting a draft on sale; the rest wait in More
  const draft = listing.status === "draft";
  const tucked = MOVES.filter((s) => s !== listing.status && !(draft && s === "available"));
  const [lead] = listing.photos;
  const v = listing.vehicle;
  const details = [
    t("km", { km: formatCount(listing.mileageKm, locale) }),
    tCar(`bodies.${listing.body}`),
    tCar(`gearboxes.${listing.transmission}`),
    v.colour,
  ].filter(Boolean);
  const selling = [
    listing.daysListed !== null && t("daysListed", { count: listing.daysListed }),
    listing.wasPriceSen !== null &&
      listing.priceCutOn !== null &&
      listing.status !== "sold" &&
      t("priceCut", { was: formatRm(listing.wasPriceSen, locale), day: formatDay(listing.priceCutOn, locale) }),
  ].filter(Boolean);

  return (
    // a card, or one row when there's width for it
    <article
      aria-labelledby={`listing-${listing.id}`}
      className="flex min-w-0 flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-4 @4xl:grid @4xl:grid-cols-[4.5rem_minmax(0,1fr)_9rem_6rem_16rem] @4xl:items-center @4xl:gap-x-4 @4xl:gap-y-0 @4xl:border-0 @4xl:bg-transparent @4xl:px-4 @4xl:py-3"
    >
      <div className="flex items-start gap-3 @4xl:contents">
        <LeadPhoto photo={lead} alt={lead ? t("photoAlt", { n: 1, count: listing.photos.length }) : t("noPhoto")} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 @4xl:contents">
          <h2
            id={`listing-${listing.id}`}
            className="wg-display text-lg font-semibold break-words @4xl:col-start-2 @4xl:row-start-1 @4xl:self-end @4xl:text-base"
          >
            {listingTitle(listing)}
          </h2>
          <p className="wg-display text-xl font-bold tabular-nums @4xl:col-start-3 @4xl:row-span-2 @4xl:row-start-1 @4xl:text-end @4xl:text-base">
            {formatRm(listing.priceSen, locale)}
          </p>
        </div>
        <div className="shrink-0 @4xl:col-start-4 @4xl:row-span-2 @4xl:row-start-1">
          <Chip size="sm" variant="soft" color={TONE[listing.status]}>
            {t(`statuses.${listing.status}`)}
          </Chip>
        </div>
      </div>
      <div className="flex flex-col gap-0.5 text-sm @4xl:col-start-2 @4xl:row-start-2 @4xl:self-start">
        <p className="break-words text-muted">{details.join(" · ")}</p>
        {selling.length > 0 && <p>{selling.join(" · ")}</p>}
      </div>

      <div className="flex flex-col gap-2 empty:hidden @4xl:col-span-full @4xl:mt-3">
        {done && <Done>{done}</Done>}
        <ScreenProblem messages="showroom.listings" error={move.error} />
      </div>

      {editing ? (
        <div className="@4xl:col-span-full @4xl:mt-3">
          <ListingForm
            editing={listing}
            photos={<ListingPhotos listing={listing} />}
            onCancel={() => setEditing(false)}
            onDone={(message) => {
              setEditing(false);
              setDone(message);
            }}
          />
        </div>
      ) : (
        listing.status !== "sold" && (
          <div className="flex flex-wrap gap-2 @4xl:col-start-5 @4xl:row-span-2 @4xl:row-start-1 @4xl:justify-end">
            {!draft ? (
              <Link
                href={`/showroom/sell?listing=${listing.id}`}
                className={buttonVariants({ variant: "secondary", size: "sm" })}
              >
                {t("sell")}
              </Link>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                isPending={move.isPending && move.variables === "available"}
                isDisabled={move.isPending}
                onPress={() => moveTo("available")}
              >
                {t("moves.available")}
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              onPress={() => {
                setDone(null);
                move.reset();
                setEditing(true);
              }}
            >
              {t("edit")}
            </Button>
            <Dropdown>
              <Button
                size="sm"
                variant="ghost"
                isPending={move.isPending && !(draft && move.variables === "available")}
                isDisabled={move.isPending}
              >
                {t("more")}
              </Button>
              <Dropdown.Popover placement="bottom end">
                <Dropdown.Menu onAction={(key) => moveTo(key as Move)}>
                  {tucked.map((s) => (
                    <Dropdown.Item key={s} id={s} textValue={t(`moves.${s}`)}>
                      {t(`moves.${s}`)}
                    </Dropdown.Item>
                  ))}
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown>
          </div>
        )
      )}
    </article>
  );
}

// every photo so far and the way to add more, at the top of the edit form
function ListingPhotos({ listing }: { listing: AdminListing }) {
  const t = useTranslations("showroom.listings");
  const queryClient = useQueryClient();
  return (
    <div className="flex flex-col gap-2">
      {listing.photos.length > 0 && (
        <ul aria-label={t("photos")} className="grid grid-cols-4 gap-2 sm:grid-cols-6">
          {listing.photos.map((p, i) => (
            <li key={p.id}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a presigned link that expires in minutes */}
              <img
                src={p.url}
                alt={t("photoAlt", { n: i + 1, count: listing.photos.length })}
                className="aspect-[4/3] w-full rounded-[var(--radius)] border border-border bg-background object-cover"
              />
            </li>
          ))}
        </ul>
      )}
      <PhotoUpload
        ownerId={listing.id}
        purpose="listing"
        texts={{
          add: t("addPhotos"),
          uploading: (progress) => t("uploading", progress),
          wrongType: t("wrongType"),
          failed: t("uploadFailed"),
        }}
        onSettled={() => queryClient.invalidateQueries({ queryKey: LISTINGS_KEY })}
      />
    </div>
  );
}

// the first photo, or an empty frame so every card lines up
function LeadPhoto({ photo, alt }: { photo: { url: string } | undefined; alt: string }) {
  const frame =
    "aspect-[4/3] w-24 shrink-0 rounded-[var(--radius)] border border-border bg-background sm:w-32 @4xl:col-start-1 @4xl:row-span-2 @4xl:row-start-1 @4xl:w-full";
  if (!photo) {
    return (
      <div role="img" aria-label={alt} className={`${frame} grid place-items-center text-muted`}>
        <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h2.3l1.4-2h7.6l1.4 2h2.3A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" />
          <circle cx="12" cy="13" r="3.5" />
        </svg>
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a presigned link that expires in minutes
    <img src={photo.url} alt={alt} className={`${frame} object-cover`} />
  );
}

// Sold only comes from recording a sale
const MOVES = ["available", "reserved", "draft"] as const;
type Move = (typeof MOVES)[number];
