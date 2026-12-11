"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, Chip, Dropdown, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { PhotoUpload } from "@/components/photo-upload";
import { QueryState, ScreenProblem } from "@/components/problem-state";
import { Done, EmptyState } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { formatCount, formatRm } from "@/lib/format";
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
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
          <p className="text-sm text-muted">{t("lead")}</p>
          {/* the Owner's sidebar has only Listings, so the rest of the Showroom starts here */}
          <nav aria-label={tNav("showroom")} className="flex flex-wrap gap-x-4 gap-y-1 text-sm font-semibold">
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
const ALL = "all";

function ByStatus({ listings }: { listings: AdminListing[] }) {
  const t = useTranslations("showroom.listings");
  const [status, setStatus] = useState<ListingStatus | typeof ALL>(ALL);
  const count = (s: ListingStatus) => listings.filter((l) => l.status === s).length;
  const present = STATUS_ORDER.filter((s) => count(s) > 0);
  const picked = status !== ALL && present.includes(status) ? status : ALL;
  const shown = STATUS_ORDER.filter((s) => picked === ALL || s === picked).flatMap((s) =>
    listings.filter((l) => l.status === s),
  );

  return (
    <>
      <ToggleButtonGroup
        aria-label={t("status")}
        selectionMode="single"
        disallowEmptySelection
        size="sm"
        className="flex-wrap"
        selectedKeys={[picked]}
        onSelectionChange={(keys) => {
          const [next] = keys;
          if (next === ALL || present.includes(next as ListingStatus)) setStatus(next as ListingStatus);
        }}
      >
        <ToggleButton id={ALL}>
          {t("all")} <span className="tabular-nums opacity-70">{listings.length}</span>
        </ToggleButton>
        {present.map((s) => (
          <ToggleButton key={s} id={s}>
            {t(`statuses.${s}`)} <span className="tabular-nums opacity-70">{count(s)}</span>
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      <ul aria-label={t("title")} className="flex flex-col gap-3">
        {shown.map((l) => (
          <li key={l.id}>
            <ListingCard listing={l} />
          </li>
        ))}
      </ul>
    </>
  );
}

function ListingCard({ listing }: { listing: AdminListing }) {
  const t = useTranslations("showroom.listings");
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
  // putting it on sale leads unless it's on sale already; the rest wait in More
  const tucked = MOVES.filter((s) => s !== listing.status && s !== "available");
  const v = listing.vehicle;
  const details = [
    t("km", { km: formatCount(listing.mileageKm, locale) }),
    listing.body,
    listing.transmission,
    v.colour,
  ].filter(Boolean);

  return (
    <article
      aria-labelledby={`listing-${listing.id}`}
      className="flex min-w-0 flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={`listing-${listing.id}`} className="wg-display text-lg font-semibold break-words">
            {listingTitle(listing)}
          </h2>
          <p className="wg-display text-xl font-bold tabular-nums">{formatRm(listing.priceSen, locale)}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Chip size="sm" variant="soft" color={TONE[listing.status]}>
            {t(`statuses.${listing.status}`)}
          </Chip>
        </div>
      </div>
      <p className="text-sm break-words text-muted">{details.join(" · ")}</p>

      {listing.photos.length > 0 && (
        <ul aria-label={t("photos")} className="grid grid-cols-3 gap-2 sm:grid-cols-5">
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

      {listing.status !== "sold" && (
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
      )}

      {done && <Done>{done}</Done>}
      <ScreenProblem messages="showroom.listings" error={move.error} />

      {editing ? (
        <ListingForm
          editing={listing}
          onCancel={() => setEditing(false)}
          onDone={(message) => {
            setEditing(false);
            setDone(message);
          }}
        />
      ) : (
        listing.status !== "sold" && (
          <div className="flex flex-wrap gap-2">
            {listing.status === "available" ? (
              <Link
                href={`/showroom/sell?listing=${listing.id}`}
                className={buttonVariants({ variant: "primary", size: "sm" })}
              >
                {t("sell")}
              </Link>
            ) : (
              <Button
                size="sm"
                variant="primary"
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
                isPending={move.isPending && move.variables !== "available"}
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

// Sold only comes from recording a sale
const MOVES = ["available", "reserved", "draft"] as const;
type Move = (typeof MOVES)[number];
