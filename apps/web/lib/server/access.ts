import "server-only";
import { serverApi } from "@/lib/server/api";
import type { ServerEnv } from "@/lib/server/env";
import type { Site } from "@/lib/site";

export const ACCESS_COOKIE = "__Host-wg_access";

const REMEMBER_MS = 60_000;
const MAX_REMEMBERED = 10_000;
const remembered = new Map<string, number>();

// the backend decides; a yes is kept for a minute so pages don't each wait on it
export async function hasDemoAccess(token: string | undefined, site: Site, clientIp: string, env: ServerEnv) {
  if (!token) return false;
  const key = `${site} ${token}`;
  if ((remembered.get(key) ?? 0) > Date.now()) return true;

  let ok = false;
  try {
    const api = serverApi(env, site, clientIp, `${ACCESS_COOKIE}=${token}`);
    ok = (await api.POST("/api/demo/access-check")).response.status === 204;
  } catch {
    ok = false;
  }

  if (!ok) {
    remembered.delete(key);
    return false;
  }
  if (remembered.size >= MAX_REMEMBERED) remembered.clear();
  remembered.set(key, Date.now() + REMEMBER_MS);
  return true;
}
