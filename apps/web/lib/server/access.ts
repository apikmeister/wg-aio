import "server-only";
import { serverApi } from "@/lib/server/api";
import type { Caller } from "@/lib/server/api";

export const ACCESS_COOKIE = "__Host-wg_access";

const REMEMBER_MS = 60_000;
const MAX_REMEMBERED = 10_000;
const remembered = new Map<string, number>();
// the backend's tokens are base64url; anything else could carry a second cookie once decoded
const TOKEN_SHAPE = /^[\w-]{20,100}$/;

export type DemoAccess = "yes" | "no" | "unreachable";

// the backend decides; a yes is kept for a minute so pages don't each wait on it
export async function demoAccess(token: string | undefined, caller: Caller): Promise<DemoAccess> {
  if (!token || !TOKEN_SHAPE.test(token)) return "no";
  const key = `${caller.site} ${token}`;
  if ((remembered.get(key) ?? 0) > Date.now()) return "yes";

  let status: number;
  try {
    const api = serverApi(caller, `${ACCESS_COOKIE}=${token}`);
    status = (await api.POST("/api/demo/access-check")).response.status;
  } catch {
    return "unreachable";
  }
  // a backend that's down isn't a no, and mustn't send a visitor back to the gate
  if (status >= 500) return "unreachable";

  if (status !== 204) {
    remembered.delete(key);
    return "no";
  }
  if (remembered.size >= MAX_REMEMBERED) remembered.clear();
  remembered.set(key, Date.now() + REMEMBER_MS);
  return "yes";
}
