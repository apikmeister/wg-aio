// Rotating a key without downtime (API_KEY, SCHEDULER_KEY, CACHE_REFRESH_KEY):
//   1. put the new key in *_NEXT on the side that checks it, redeploy
//   2. make it the current key on the side that sends it, redeploy
//   3. on the checking side move *_NEXT to current, clear *_NEXT, redeploy
import { randomBytes } from "node:crypto";

console.log(randomBytes(32).toString("base64url"));
