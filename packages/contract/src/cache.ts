import { LANGUAGES } from "./enums.js";

// the public data apps/web caches, one tag per data set and language
export const CACHE_DATA_SETS = [
  "prices",
  "branches",
  "closed-dates",
  "listings",
  "booking-terms",
  "points",
  "rewards",
] as const;

export const cacheTag = (set: (typeof CACHE_DATA_SETS)[number], language: (typeof LANGUAGES)[number]) =>
  `${set}:${language}`;

export const ALL_CACHE_TAGS = CACHE_DATA_SETS.flatMap((set) => LANGUAGES.map((language) => cacheTag(set, language)));
