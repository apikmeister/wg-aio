import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const generate = () =>
  spawnSync(process.execPath, ["--import", "tsx", "scripts/keys-generate.ts"], {
    cwd: resolve(import.meta.dirname, ".."),
    encoding: "utf8",
  });

describe("pnpm keys:generate", () => {
  it("prints a fresh 32-byte base64url key each run", () => {
    const a = generate();
    const b = generate();
    expect(a.status, a.stderr).toBe(0);

    const key = a.stdout.trim();
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(key, "base64url")).toHaveLength(32);
    expect(b.stdout.trim()).not.toBe(key);
  });
});
