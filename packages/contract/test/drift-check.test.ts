import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

const pkg = resolve(import.meta.dirname, "..");
const run = (...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", "scripts/contract.ts", ...args], { cwd: pkg, encoding: "utf8" });

describe("the contract drift check", () => {
  let out: string;
  beforeEach(() => {
    out = mkdtempSync(join(tmpdir(), "wg-contract-"));
    const gen = run("generate", "--out", out);
    expect(gen.status, gen.stderr).toBe(0);
  });

  it("passes when the generated files match the current schemas", () => {
    const check = run("check", "--generated", out);
    expect(check.status, check.stderr).toBe(0);
  });

  it("fails and names openapi.json when the document is stale", () => {
    const file = join(out, "openapi.json");
    writeFileSync(file, readFileSync(file, "utf8").replace('"ok"', '"fine"'));
    const check = run("check", "--generated", out);
    expect(check.status).toBe(1);
    expect(check.stderr).toContain("openapi.json");
    expect(check.stderr).toContain("pnpm contract:generate");
  });

  it("fails and names schema.d.ts when the client types are stale", () => {
    writeFileSync(join(out, "schema.d.ts"), "export interface paths {}\n");
    const check = run("check", "--generated", out);
    expect(check.status).toBe(1);
    expect(check.stderr).toContain("schema.d.ts");
  });
});
