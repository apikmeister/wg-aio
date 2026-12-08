import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { COMMON_PASSWORDS } from "./common-passwords.js";

const derive = promisify(argon2);

// OWASP's argon2id minimum
const PARAMS = { memory: 19_456, passes: 2, parallelism: 1 };
const TAG_LENGTH = 32;

const b64 = (buf: Buffer) => buf.toString("base64").replace(/=+$/, "");

async function argon2id(secret: string, nonce: Buffer, p: typeof PARAMS) {
  return derive("argon2id", { message: secret, nonce, tagLength: TAG_LENGTH, ...p });
}

// PHC string, the format every argon2 library reads
export async function hashPassword(secret: string): Promise<string> {
  const salt = randomBytes(16);
  const tag = await argon2id(secret, salt, PARAMS);
  const { memory, passes, parallelism } = PARAMS;
  return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${b64(salt)}$${b64(tag)}`;
}

const PHC = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

export async function verifyPassword(stored: string, secret: string): Promise<boolean> {
  const m = PHC.exec(stored);
  if (!m) return false;
  const p = { memory: Number(m[1]), passes: Number(m[2]), parallelism: Number(m[3]) };
  const expected = Buffer.from(m[5]!, "base64");
  if (expected.length !== TAG_LENGTH) return false;
  const tag = await argon2id(secret, Buffer.from(m[4]!, "base64"), p);
  return timingSafeEqual(tag, expected);
}

// same work as a real check, so an unknown account takes as long as a known one
const dummy = hashPassword("no account has this password");
export async function burnPasswordCheck(secret: string) {
  await verifyPassword(await dummy, secret);
}

export const PASSWORD_MIN_LENGTH = 10;

export type PasswordProblem = "too-short" | "common";

export function passwordProblem(secret: string): PasswordProblem | undefined {
  if (secret.length < PASSWORD_MIN_LENGTH) return "too-short";
  if (COMMON_PASSWORDS.has(secret.toLowerCase())) return "common";
  return undefined;
}
