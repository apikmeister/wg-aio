import "server-only";
import { serverApi } from "@/lib/server/api";
import type { Caller } from "@/lib/server/api";

export const ACCESS_COOKIE = "__Host-wg_access";

const REMEMBER_MS = 60_000;
const MAX_REMEMBERED = 10_000;
const remembered = new Map<string, number>();
// the backend's tokens are base64url; anything else could carry a second cookie once decoded
const TOKEN_SHAPE = /^[\w-]{20,100}$/;

// the backend decides; a yes is kept for a minute so pages don't each wait on it
export async function hasDemoAccess(token: string | undefined, caller: Caller) {
  if (!token || !TOKEN_SHAPE.test(token)) return false;
  const key = `${caller.site} ${token}`;
  if ((remembered.get(key) ?? 0) > Date.now()) return true;

  let ok = false;
  try {
    const api = serverApi(caller, `${ACCESS_COOKIE}=${token}`);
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
