"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { HeartIcon } from "@/components/public/icons";
import { SAVED_HREF } from "@/lib/public-site";
import type { PublicListing } from "@/lib/public-site";
import { useSavedCars } from "@/lib/saved-cars";

// the heart: round on a card's photo, with words on a car's own page
export function SaveCar({ car, labelled = false }: { car: PublicListing; labelled?: boolean }) {
  const t = useTranslations("public.showroom");
  const { isSaved, toggle } = useSavedCars();
  const saved = isSaved(car.id);
  if (labelled) {
    return (
      <button
        type="button"
        aria-pressed={saved}
        onClick={() => toggle(car.id)}
        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-border px-4 text-sm font-semibold transition-colors hover:bg-default focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus aria-pressed:border-transparent aria-pressed:bg-default"
      >
        <span className={saved ? "text-danger" : ""}>
          <HeartIcon filled={saved} />
        </span>
        {saved ? t("saved") : t("save")}
      </button>
    );
  }
  return (
    <button
      type="button"
      aria-pressed={saved}
      aria-label={t("saveCar", { car: car.title })}
      onClick={() => toggle(car.id)}
      className={`absolute top-2 right-2 z-10 grid size-11 place-items-center rounded-full bg-surface shadow-[0_1px_4px_rgb(0_0_0/0.16)] transition-transform focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus active:scale-90 motion-reduce:transition-none ${saved ? "text-danger" : "text-foreground"}`}
    >
      <HeartIcon filled={saved} size={20} />
    </button>
  );
}

// in the car pages' header, once something is saved
export function SavedLink() {
  const t = useTranslations("public.showroom");
  const { saved } = useSavedCars();
  if (saved.length === 0) return null;
  return (
    <Link
      href={SAVED_HREF}
      aria-label={t("savedLink", { count: saved.length })}
      className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-semibold tabular-nums transition-colors hover:bg-default focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
    >
      <span className="text-danger">
        <HeartIcon filled size={18} />
      </span>
      {saved.length}
    </Link>
  );
}
