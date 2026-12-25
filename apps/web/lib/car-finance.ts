import type { PublicListing } from "@/lib/public-site";

export type Finance = PublicListing["finance"];

// Malaysian hire purchase charges flat interest on the whole loan for every year of it
export function monthlySen(priceSen: number, { rateBp, downPct, years }: Finance) {
  const loan = loanSen(priceSen, downPct);
  const interest = (loan * rateBp * years) / 10_000;
  // whole ringgit, rounded up, the way a bank quotes it
  return Math.ceil((loan + interest) / (years * 12) / 100) * 100;
}

export const loanSen = (priceSen: number, downPct: number) => Math.round((priceSen * (100 - downPct)) / 100);
