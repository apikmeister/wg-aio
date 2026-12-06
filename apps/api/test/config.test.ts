import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const base = {
  API_KEY: "a".repeat(40),
  SCHEDULER_KEY: "b".repeat(40),
  ORIGIN_ROOT: "https://wg.test",
  ORIGIN_CLUB: "https://club.wg.test",
  ORIGIN_ADMIN: "https://admin.wg.test",
  DATABASE_URL: "postgres://app@db/wg",
  IP_HASH_SALT: "s".repeat(32),
  AUTH_SECRET: "t".repeat(32),
  WEB_URL: "http://web:3000",
  CACHE_REFRESH_KEY: "c".repeat(40),
  S3_REGION: "us-east-1",
  S3_BUCKET: "wg-photos",
  S3_ACCESS_KEY_ID: "key-id",
  S3_SECRET_ACCESS_KEY: "secret",
};
const demo = {
  DEMO_ACCESS_CODE: "secret-code-1234",
  DEMO_PERSONA_PASSWORD: "persona password",
  DEMO_RESET_DATABASE_URL: "postgres://wg_demo_reset@db/wg",
};

describe("the Demo Mode settings", () => {
  it("aren't needed, or kept, with Demo Mode off", () => {
    expect(loadConfig(base).demo).toBeUndefined();
    expect(loadConfig({ ...base, ...demo, DEMO_MODE: "false" }).demo).toBeUndefined();
  });

  it("are all required with Demo Mode on, naming what's missing but never a value", () => {
    expect(() => loadConfig({ ...base, DEMO_MODE: "true" })).toThrow(
      "Bad or missing settings: DEMO_ACCESS_CODE, DEMO_PERSONA_PASSWORD, DEMO_RESET_DATABASE_URL",
    );
    expect(() => loadConfig({ ...base, ...demo, DEMO_MODE: "true", DEMO_PERSONA_PASSWORD: "short" })).toThrow(
      /^Bad or missing settings: DEMO_PERSONA_PASSWORD$/,
    );
    expect(loadConfig({ ...base, ...demo, DEMO_MODE: "true" }).demo).toEqual({
      accessCode: demo.DEMO_ACCESS_CODE,
      personaPassword: demo.DEMO_PERSONA_PASSWORD,
      resetDatabaseUrl: demo.DEMO_RESET_DATABASE_URL,
    });
  });
});
