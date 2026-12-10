import { and, asc, eq } from "drizzle-orm";
import { serviceGroup, serviceSummary } from "../catalogue.js";
import type { Db } from "../db/client.js";
import { branchService, service, serviceRate } from "../db/schema/index.js";

type SizeClass = (typeof serviceRate.$inferSelect)["sizeClass"];

export type MenuItem = ReturnType<typeof serviceSummary> & {
  requiresAnyOf: string[] | null;
  family: string | null;
  group: ReturnType<typeof serviceGroup>;
  priceSen: number;
  durationMin: number;
};

// what a Customer can book online at a Branch, priced for one Size Class; staff can add the rest at check-in
export async function menuFor(
  db: Pick<Db, "select">,
  branchId: string,
  sizeClass: SizeClass,
  { onlineOnly = true } = {},
): Promise<MenuItem[]> {
  const rows = await db
    .select({ svc: service, rate: serviceRate })
    .from(branchService)
    .innerJoin(service, eq(service.id, branchService.serviceId))
    .innerJoin(serviceRate, and(eq(serviceRate.serviceId, service.id), eq(serviceRate.sizeClass, sizeClass)))
    .where(
      and(
        eq(branchService.branchId, branchId),
        onlineOnly ? eq(service.bookableOnline, true) : undefined,
        eq(service.pricing, "size_class"),
      ),
    )
    .orderBy(asc(service.sort), asc(service.code));
  return rows.map(({ svc, rate }) => ({
    ...serviceSummary(svc),
    requiresAnyOf: svc.requiresAnyOf,
    family: svc.family,
    group: serviceGroup(svc),
    priceSen: rate.priceSen,
    durationMin: rate.durationMin,
  }));
}

// a menu item as the screens that pick Services see it
export const bookable = (item: MenuItem) => ({
  id: item.id,
  code: item.code,
  name: item.name,
  bayType: item.bayType,
  isAddOn: item.isAddOn,
  priceSen: item.priceSen,
  durationMin: item.durationMin,
  group: item.group,
  goesWith: item.requiresAnyOf ?? [],
});

export type ServicePick =
  { ok: true; items: MenuItem[] } | { ok: false; slug: "service-not-offered" | "add-on-rule"; message: string };

// the Services as picked, in the order they run
export function pickServices(menu: MenuItem[], serviceIds: string[]): ServicePick {
  const items = serviceIds.map((id) => menu.find((m) => m.id === id));
  if (items.some((i) => !i)) {
    return { ok: false, slug: "service-not-offered", message: "This Branch doesn't offer that Service online" };
  }
  const picked = items as MenuItem[];
  const has = new Set(serviceIds);
  for (const item of picked) {
    if (item.requiresAnyOf && !item.requiresAnyOf.some((id) => has.has(id))) {
      const needs = menu.filter((m) => item.requiresAnyOf!.includes(m.id)).map((m) => m.name.en);
      return { ok: false, slug: "add-on-rule", message: `${item.name.en} needs ${needs.join(" or ")}` };
    }
  }
  const families = picked.flatMap((i) => (i.family ? [i.family] : []));
  const twice = families.find((f, i) => families.indexOf(f) !== i);
  if (twice) return { ok: false, slug: "add-on-rule", message: `Only one ${twice} per Booking` };
  return { ok: true, items: [...picked].sort((a, b) => menu.indexOf(a) - menu.indexOf(b)) };
}

export function addOnRules(menu: MenuItem[]) {
  const families = new Map<string, string[]>();
  for (const item of menu) {
    if (item.family) families.set(item.family, [...(families.get(item.family) ?? []), item.id]);
  }
  return {
    requires: menu.flatMap((item) => (item.requiresAnyOf ? [{ serviceId: item.id, anyOf: item.requiresAnyOf }] : [])),
    atMostOne: [...families.values()].filter((ids) => ids.length > 1),
  };
}
