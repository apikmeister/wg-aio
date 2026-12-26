import { useLocale, useTranslations } from "next-intl";
import type { EstimateLine, ShownSize } from "@/components/public/estimate-tray";
import type { CarriedOver } from "@/components/public/handoff-dialog";
import { useTileName } from "@/components/public/price-bay";
import { shownSize, useEstimatePicks } from "@/lib/estimate-picks";
import { formatPrice } from "@/lib/format";
import { listTotal, pickedTiles, serviceName, totalFrom, withoutTile } from "@/lib/public-site";
import type { CatalogueService } from "@/lib/public-site";

// the tab's picks, named and priced from the catalogue
export function useEstimate(services: CatalogueService[] | undefined) {
  const t = useTranslations("public.prices");
  const locale = useLocale();
  const tileName = useTileName(services);
  const { size: picked, choice, pickSize, setChoice } = useEstimatePicks(services);
  const all = services ?? [];
  const size = shownSize(picked);
  const sizeShown: ShownSize = { name: t(`sizes.${size}.name`), picked: picked !== null };
  const priceFor = (codes: string[]) => (picked ? listTotal(all, codes, picked) : totalFrom(all, codes));
  const priceText = (sen: number) => {
    const price = formatPrice(sen, locale);
    return picked ? price : t("from", { price });
  };
  const tiles = pickedTiles(all, choice, size);
  const codes = tiles.flatMap((tile) => tile.codes);
  const lines: EstimateLine[] = tiles.map((tile) => ({
    key: tile.id,
    name: tileName(tile),
    services: tile.codes.map((code) => serviceName(all, code, locale) ?? code).join(" + "),
    price: priceText(priceFor(tile.codes)),
  }));
  const total = priceText(priceFor(codes));
  const carried: CarriedOver | null =
    codes.length > 0 ? { kind: "booking", size: sizeShown, lines, estimate: total } : null;
  const remove = (key: string) => {
    const tile = tiles.find((p) => p.id === key);
    if (tile) setChoice(withoutTile(choice, tile));
  };
  return { picked, size, sizeShown, choice, pickSize, setChoice, codes, lines, total, carried, remove };
}
