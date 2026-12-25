import { PRICE_CUT_DAYS } from "@wg/contract";
import type { CarSpecs, CarSpecsBody, Translated } from "@wg/contract";
import type { z } from "zod";
import type { listing } from "../db/schema/index.js";
import { DAY } from "../time.js";

type Row = typeof listing.$inferSelect;
type Specs = z.infer<typeof CarSpecs>;
type SpecsEdit = { [K in keyof z.infer<typeof CarSpecsBody>]?: z.infer<typeof CarSpecsBody>[K] | undefined };

export const specsOf = (l: Row): Specs => ({
  variant: l.variant,
  condition: l.condition,
  registeredYear: l.registeredYear,
  engineCc: l.engineCc,
  powerHp: l.powerHp,
  fuel: l.fuel,
  gears: l.gears,
  drive: l.drive,
  seats: l.seats,
  doors: l.doors,
  owners: l.owners,
  serviceHistory: l.serviceHistory,
  warrantyUntil: l.warrantyUntil,
  importCountry: l.importCountry,
  auctionGrade: l.auctionGrade,
  features: l.features,
  featuresOther: l.featuresOther as z.infer<typeof Translated> | null,
});

// a car that isn't recond can't keep an import country or auction grade
export function recondProblem(was: Pick<Row, "condition" | "importCountry" | "auctionGrade"> | null, edit: SpecsEdit) {
  const now = { ...(was ?? { condition: "used", importCountry: null, auctionGrade: null }), ...edit };
  if (now.condition === "recond") return null;
  return [
    ...(now.importCountry != null ? [{ path: "specs.importCountry", message: "Only for a recond car" }] : []),
    ...(now.auctionGrade != null ? [{ path: "specs.auctionGrade", message: "Only for a recond car" }] : []),
  ];
}

type Priced = Pick<Row, "priceSen" | "wasPriceSen" | "priceCutAt">;

// a lower price keeps "was" from a cut still showing, so two quick cuts read as one bigger drop; a raise ends it
export function priceChange(was: Priced, priceSen: number | undefined, now: Date): Partial<Priced> {
  if (priceSen === undefined || priceSen === was.priceSen) return {};
  if (priceSen > was.priceSen) return { wasPriceSen: null, priceCutAt: null };
  const showing = was.priceCutAt && now.getTime() - was.priceCutAt.getTime() < PRICE_CUT_DAYS * DAY;
  return { wasPriceSen: showing && was.wasPriceSen ? was.wasPriceSen : was.priceSen, priceCutAt: now };
}
