import { describe, expect, it } from "vitest";
import { hashPassword, passwordProblem, verifyPassword } from "../src/auth/password.js";

describe("passwords", () => {
  it("hashes with argon2id and verifies the same password", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=\d+,t=\d+,p=\d+\$/);
    expect(hash).not.toContain("correct horse battery");
    expect(await verifyPassword(hash, "correct horse battery")).toBe(true);
  });

  it("refuses a wrong password", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(await verifyPassword(hash, "correct horse batterz")).toBe(false);
  });

  it("salts every hash", async () => {
    expect(await hashPassword("correct horse battery")).not.toBe(await hashPassword("correct horse battery"));
  });

  it("treats a malformed stored hash as a wrong password", async () => {
    expect(await verifyPassword("not-a-hash", "anything at all")).toBe(false);
  });

  it("needs at least 10 characters", () => {
    expect(passwordProblem("short-pw1")).toBe("too-short");
    expect(passwordProblem("long enough pass")).toBeUndefined();
  });

  it("refuses common passwords, whatever the case", () => {
    expect(passwordProblem("1234567890")).toBe("common");
    expect(passwordProblem("Password123")).toBe("common");
  });
});
