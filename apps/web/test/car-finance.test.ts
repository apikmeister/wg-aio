import { describe, expect, it } from "vitest";
import { loanSen, monthlySen } from "@/lib/car-finance";

describe("a car's monthly estimate", () => {
  it("charges flat interest on the loan for every year, rounded up to the ringgit", () => {
    // RM168,800, 10% down: a RM151,920 loan, plus 3% x 9 years = RM192,938.40 over 108 months
    expect(loanSen(16_880_000, 10)).toBe(15_192_000);
    expect(monthlySen(16_880_000, { rateBp: 300, downPct: 10, years: 9 })).toBe(178_700);
  });

  it("is the price split evenly with no interest and nothing down", () => {
    expect(monthlySen(12_000_000, { rateBp: 0, downPct: 0, years: 5 })).toBe(200_000);
  });

  it("drops as the down payment grows", () => {
    const at = (downPct: number) => monthlySen(10_000_000, { rateBp: 250, downPct, years: 7 });
    expect(at(30)).toBeLessThan(at(10));
  });
});
