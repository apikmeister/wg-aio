import { describe, expect, it } from "vitest";
import { formatPhone, toE164, toIdentifier, toPhone } from "@/lib/phone";

describe("showing a stored number the local way", () => {
  it.each([
    ["+601100001001", "011-0000 1001"],
    ["+60123456789", "012-345 6789"],
    ["+60198765432", "019-876 5432"],
    ["+60312345678", "03-1234 5678"],
    ["+6041234567", "04-123 4567"],
    ["+6082123456", "082-123 456"],
    ["+601300881234", "1300-88 1234"],
    ["+601800221234", "1800-22 1234"],
  ])("%s reads as %s", (stored, shown) => {
    expect(formatPhone(stored)).toBe(shown);
  });

  it.each(["+6591234567", "+628123456789", "+60123", "+60 11-0000 1001", "011-•••• 1001", "ahmad@example.test", ""])(
    "leaves %j as it is",
    (other) => {
      expect(formatPhone(other)).toBe(other);
    },
  );

  it("gives back what was typed once it is stored again", () => {
    const shown = formatPhone("+601100001001");
    expect(toE164("+60", shown)).toBe("+601100001001");
    expect(toIdentifier(shown)).toBe("+601100001001");
  });
});

describe("the phone staff type", () => {
  it.each([
    ["011-0000 1001", "+601100001001"],
    ["60123456789", "+60123456789"],
    ["+60 12-345 6789", "+60123456789"],
    ["+65 9123 4567", "+6591234567"],
  ])("takes %s as %s", (typed, phone) => {
    expect(toPhone(typed)).toBe(phone);
  });

  it.each(["", "abc", "0123", "03-1234 5678", "ahmad@example.test", "011-0000 1001 x"])("refuses %j", (typed) => {
    expect(toPhone(typed)).toBeNull();
  });
});
