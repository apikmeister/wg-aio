import type { SIZE_CLASSES } from "@wg/contract";

type SizeClass = (typeof SIZE_CLASSES)[number];
export type Search = Record<string, string | string[] | undefined>;

// what the public site (or a Garage link) may preselect; the server prices everything again
export type Handoff = { vehicle?: string; size?: SizeClass; branch?: string; services: string[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE = /^[a-z0-9_]{1,64}$/;
const SIZES: readonly string[] = ["S", "M", "L", "XL"] satisfies SizeClass[];

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

// anything else in the URL, a total or a price included, is never read
export function readHandoff(search: Search): Handoff {
  const vehicle = first(search.vehicle);
  const size = first(search.size)?.toUpperCase();
  const branch = first(search.branch)?.trim().toLowerCase();
  const services = [search.services ?? []]
    .flat()
    .flatMap((s) => s.split(","))
    .map((s) => s.trim().toLowerCase())
    .filter((s) => CODE.test(s));
  return {
    ...(vehicle && UUID.test(vehicle) ? { vehicle: vehicle.toLowerCase() } : {}),
    ...(size && SIZES.includes(size) ? { size: size as SizeClass } : {}),
    ...(branch && (CODE.test(branch) || UUID.test(branch)) ? { branch } : {}),
    services: [...new Set(services)].slice(0, 10),
  };
}
