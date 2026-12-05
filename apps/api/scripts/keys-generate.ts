// Rotate: set *_NEXT where the key is checked, then make it current where it's sent, then promote *_NEXT. Redeploy each step.
import { randomBytes } from "node:crypto";

console.log(randomBytes(32).toString("base64url"));
