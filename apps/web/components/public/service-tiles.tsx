import { useLocale, useTranslations } from "next-intl";
import { coverLink } from "@/components/club/parts";
import { marker } from "@/components/marker";
import { HomeSection } from "@/components/public/home-section";
import { ArrowDownIcon } from "@/components/public/icons";
import { PhotoSlot } from "@/components/public/photo-slot";
import { formatPrice } from "@/lib/format";
import { LADDER, filmFrom, insideFrom, quotationServices, stepFrom } from "@/lib/public-site";
import type { CatalogueService, StepId } from "@/lib/public-site";

type Tile = { leadsTo: StepId | "inside" | "film"; name: string; fromSen: number | null };

const stepOf = ({ leadsTo }: Tile) => (leadsTo === "inside" || leadsTo === "film" ? null : leadsTo);

function useTiles(services: CatalogueService[]): Tile[] {
  const t = useTranslations("public");
  const inside = insideFrom(services);
  const tiles: Tile[] = LADDER.flatMap((step) => {
    const fromSen = stepFrom(services, step);
    return fromSen === null ? [] : [{ leadsTo: step.id, name: t(`prices.steps.${step.id}.name`), fromSen }];
  });
  if (inside !== null) tiles.push({ leadsTo: "inside", name: t("tiles.inside"), fromSen: inside });
  if (quotationServices(services).length > 0) {
    tiles.push({ leadsTo: "film", name: t("prices.film"), fromSen: filmFrom(services) });
  }
  return tiles;
}

const SHAPES = [
  "col-span-2 [--tile-h:8rem]",
  "md:col-span-3",
  "md:col-span-3",
  "col-span-2 [--tile-h:8rem]",
  "md:col-span-2",
  "md:col-span-3",
];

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
            key={tile.leadsTo}
            tile={tile}
            chosen={tile.leadsTo === chosen}
            onStep={onStep}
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
  onStep,
  shape,
}: {
  tile: Tile;
  chosen: boolean;
  onStep: (step: StepId) => void;
  shape: string;
}) {
  const t = useTranslations("public");
  const locale = useLocale();
  const step = stepOf(tile);
  return (
    <li className={`group relative ${shape}`}>
      <PhotoSlot
        what={t(`tiles.photos.${tile.leadsTo}`)}
        className={`h-[var(--tile-h,6.5rem)] rounded-[22px] transition-transform duration-300 group-hover:scale-[0.985] md:h-48 ${chosen ? "outline-2 outline-offset-4 outline-foreground" : ""}`}
      />
      <div className="mt-3 flex items-start justify-between gap-3">
        <a
          href={step ? "#size" : `#${tile.leadsTo}`}
          onClick={() => step && onStep(step)}
          className={`min-w-0 text-sm leading-snug font-bold md:text-base ${coverLink}`}
        >
          <span className="block">{tile.name}</span>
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
              ? "border-foreground bg-foreground text-background"
              : "border-foreground/30 group-hover:border-foreground"
          }`}
        >
          {/* it goes down the page, to the prices */}
          <ArrowDownIcon />
        </span>
      </div>
    </li>
  );
}
