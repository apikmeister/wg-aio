import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const apiDir = fileURLToPath(new URL("..", import.meta.url));
const drizzleKit = join(apiDir, "node_modules", "drizzle-kit", "bin.cjs");

describe("migrations", () => {
  it("cover every change in the schema", () => {
    const out = mkdtempSync(join(tmpdir(), "wg-drift-"));
    try {
      cpSync(join(apiDir, "drizzle"), out, { recursive: true });
      // drizzle-kit joins --out onto the cwd, so it has to be relative
      const run = spawnSync(
        process.execPath,
        [
          drizzleKit,
          "generate",
          "--dialect",
          "postgresql",
          "--schema",
          "./src/db/schema/index.ts",
          "--casing",
          "snake_case",
          "--out",
          relative(apiDir, out),
        ],
        { cwd: apiDir, encoding: "utf8" },
      );
      expect(run.stdout + run.stderr).toContain("No schema changes");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 60_000);
});
