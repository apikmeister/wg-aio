import { describe, expect, it } from "vitest";
import { malaysianMobile, maskPhone } from "../src/phone.js";

describe("masking a phone for a list", () => {
  it.each([
    ["+601100001001", "011-•••• 1001"],
    ["+60123456789", "012-•••• 6789"],
    ["+60312345678", "03-•••• 5678"],
    ["+6082123456", "082-•••• 3456"],
    ["+6591234567", "+65 •••• 4567"],
  ])("%s shows as %s", (phone, masked) => {
    expect(maskPhone(phone)).toBe(masked);
  });

  it("never carries the middle digits", () => {
    expect(maskPhone("+601198765432")).not.toMatch(/9876/);
  });
});

describe("reading a typed Malaysian mobile", () => {
  it.each(["011-0000 1001", "60110000 1001", "+60 11-0000 1001", "+601100001001"])("%s is +601100001001", (typed) => {
    expect(malaysianMobile(typed)).toBe("+601100001001");
  });

  it("refuses a landline or a foreign number", () => {
    expect(malaysianMobile("03-1234 5678")).toBeUndefined();
    expect(malaysianMobile("+6591234567")).toBeUndefined();
  });
});
