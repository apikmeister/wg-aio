export const API_KEY = "web-api-key-web-api-key-web-api-key-web-a";
export const CACHE_REFRESH_KEY = "test-cache-key-0123456789abcdefghijklmno";

export function setTestEnv(overrides: Record<string, string> = {}) {
  Object.assign(process.env, {
    BACKEND_URL: "http://127.0.0.1:9",
    API_KEY,
    CACHE_REFRESH_KEY,
    CACHE_REFRESH_KEY_NEXT: "",
    ORIGIN_ROOT: "http://localhost:3000",
    ORIGIN_CLUB: "http://club.localhost:3000",
    ORIGIN_ADMIN: "http://admin.localhost:3000",
    DEMO_MODE: "false",
    TRUSTED_PROXY_HOPS: "1",
    STORAGE_ORIGIN: "",
    ...overrides,
  });
}
