import { SIZE_CLASSES } from "@wg/contract/client";
import { isUuid } from "@/lib/uuid";

export type SizeClass = (typeof SIZE_CLASSES)[number];
export type SearchParams = Record<string, string | string[] | undefined>;

// what the public site (or a Garage link) may preselect; the server prices everything again
// day: the day to show times for, e.g. after a failed payment let its time go
export type Handoff = { vehicle?: string; size?: SizeClass; branch?: string; day?: string; services: string[] };

const CODE = /^[a-z0-9_]{1,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const isSizeClass = (v: string | undefined): v is SizeClass => SIZE_CLASSES.some((s) => s === v);

// the one Service a Quotation Request link names, by code
export const handedService = (search: SearchParams) => readHandoff({ services: search.service }).services[0] ?? null;

// anything else in the URL, a total or a price included, is never read
export function readHandoff(search: SearchParams): Handoff {
  const vehicle = first(search.vehicle);
  const size = first(search.size)?.toUpperCase();
  const branch = first(search.branch)?.trim().toLowerCase();
  const day = first(search.day);
  const services = [search.services ?? []]
    .flat()
    .flatMap((s) => s.split(","))
    .map((s) => s.trim().toLowerCase())
    .filter((s) => CODE.test(s));
  return {
    ...(vehicle && isUuid(vehicle) ? { vehicle: vehicle.toLowerCase() } : {}),
    ...(isSizeClass(size) ? { size } : {}),
    ...(branch && (CODE.test(branch) || isUuid(branch)) ? { branch } : {}),
    ...(day && DAY.test(day) ? { day } : {}),
    services: [...new Set(services)].slice(0, 10),
  };
}
