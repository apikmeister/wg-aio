import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { serverEnv } from "@/lib/server/env";
import { setTestEnv } from "./support/env";

describe("the bucket's origin", () => {
  beforeEach(() => setTestEnv({ STORAGE_ORIGIN: "" }));
  afterEach(() => vi.unstubAllEnvs());

  it("is required in production, and says so by name", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => serverEnv()).toThrow("Bad or missing settings: STORAGE_ORIGIN (required in production)");
    vi.stubEnv("STORAGE_ORIGIN", "https://photos.example.test/some/path");
    expect(serverEnv().storageOrigin).toBe("https://photos.example.test");
  });

  it("can be left out in development and tests", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(serverEnv().storageOrigin).toBeUndefined();
  });
});
