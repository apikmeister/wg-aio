import { useLocale, useTranslations } from "next-intl";
import { ArrowUpRight } from "@/components/arrow-up-right";
import { coverLink } from "@/components/club/parts";
import { marker } from "@/components/marker";
import { HomeSection } from "@/components/public/home-section";
import { PhotoSlot } from "@/components/public/photo-slot";
import { formatPrice } from "@/lib/format";
import { LADDER, filmFrom, insideFrom, quotationServices, stepFrom } from "@/lib/public-site";
import type { CatalogueService, StepId } from "@/lib/public-site";

type Tile = {
  key: StepId | "inside" | "film";
  name: string;
  fromSen: number | null;
  href: string;
  step?: StepId;
};

function useTiles(services: CatalogueService[]): Tile[] {
  const t = useTranslations("public");
  const inside = insideFrom(services);
  return [
    ...LADDER.flatMap((step) => {
      const fromSen = stepFrom(services, step);
      if (fromSen === null) return [];
      return [{ key: step.id, name: t(`prices.steps.${step.id}.name`), fromSen, href: "#size", step: step.id }];
    }),
    ...(inside === null ? [] : [{ key: "inside" as const, name: t("tiles.inside"), fromSen: inside, href: "#inside" }]),
    ...(quotationServices(services).length === 0
      ? []
      : [{ key: "film" as const, name: t("prices.film"), fromSen: filmFrom(services), href: "#film" }]),
  ];
}

// wide and narrow take turns, row by row
const SHAPES = [
  "col-span-2 [--tile-h:11rem]",
  "md:col-span-3",
  "md:col-span-3",
  "col-span-2 [--tile-h:11rem]",
  "md:col-span-2",
  "md:col-span-3",
];

// a step's tile picks it and moves on to the car's size; the others lead to their block in the price list
export function ServiceTiles({
  services,
  chosen,
  onStep,
}: {
  services: CatalogueService[];
  chosen: StepId | null;
  onStep: (step: StepId) => void;
}) {
  const t = useTranslations("public");
  const tiles = useTiles(services);
  if (tiles.length === 0) return null;
  return (
    <HomeSection name={t("tiles.label")} title={t.rich("tiles.title", marker)}>
      <ul
        aria-label={t("tiles.label")}
        className="grid grid-cols-2 gap-x-3 gap-y-6 md:grid-cols-5 md:gap-x-5 md:gap-y-10"
      >
        {tiles.map((tile, i) => (
          <ServiceTile
            key={tile.key}
            tile={tile}
            chosen={tile.step !== undefined && tile.step === chosen}
            onPick={() => tile.step && onStep(tile.step)}
            shape={SHAPES[i % SHAPES.length]!}
          />
        ))}
      </ul>
    </HomeSection>
  );
}

function ServiceTile({
  tile,
  chosen,
  onPick,
  shape,
}: {
  tile: Tile;
  chosen: boolean;
  onPick: () => void;
  shape: string;
}) {
  const t = useTranslations("public");
  const locale = useLocale();
  return (
    <li className={`group relative ${shape}`}>
      <PhotoSlot
        what={t(`tiles.photos.${tile.key}`)}
        className={`h-[var(--tile-h,9rem)] rounded-[22px] transition-transform duration-300 group-hover:scale-[0.985] md:h-60 ${chosen ? "outline-2 outline-offset-4 outline-accent" : ""}`}
      />
      <div className="mt-3 flex items-start justify-between gap-3">
        <a
          href={tile.href}
          onClick={onPick}
          className={`min-w-0 text-sm leading-snug font-bold md:text-base ${coverLink}`}
        >
          <span className={`block ${chosen ? "text-accent" : ""}`}>{tile.name}</span>
          <span className="block font-semibold text-muted">
            {tile.fromSen === null
              ? t("prices.getQuote")
              : t("prices.from", { price: formatPrice(tile.fromSen, locale) })}
          </span>
          {chosen && <span className="sr-only">{t("prices.chosen")}</span>}
        </a>
        <span
          aria-hidden
          className={`grid size-9 shrink-0 place-items-center rounded-full border transition-colors ${
            chosen
              ? "border-accent bg-accent text-accent-foreground"
              : "border-white/40 group-hover:border-accent group-hover:text-accent"
          }`}
        >
          <ArrowUpRight />
        </span>
      </div>
    </li>
  );
}
