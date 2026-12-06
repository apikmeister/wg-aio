import { createHash, timingSafeEqual } from "node:crypto";

const digest = (s: string) => createHash("sha256").update(s).digest();

// hashing first keeps the buffers the same length, so the key's length doesn't leak
export function keyMatches(given: string | undefined, keys: { current: string; next?: string | undefined }) {
  if (!given) return false;
  const g = digest(given);
  let ok = false;
  for (const k of [keys.current, keys.next]) {
    if (k && timingSafeEqual(g, digest(k))) ok = true;
  }
  return ok;
}

export function bearer(authorization: string | null): string | undefined {
  return authorization?.startsWith("Bearer ") ? authorization.slice(7) : undefined;
}
