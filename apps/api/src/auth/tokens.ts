import { createHash, createHmac, randomBytes, randomInt } from "node:crypto";
import type { BinaryLike } from "node:crypto";

export const newToken = () => randomBytes(32).toString("base64url");
// 32 bytes in base64url: a newToken() or a keyed() digest
export const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;
export const sha256 = (value: string) => createHash("sha256").update(value).digest();
export const keyed = (secret: BinaryLike, value: string) => createHmac("sha256", secret).update(value).digest();

export const OTP_DIGITS = 6;
export const newOtpCode = () => String(randomInt(0, 10 ** OTP_DIGITS)).padStart(OTP_DIGITS, "0");

// no 0/O or 1/I, so it reads out loud
const REFERRAL_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const newReferralCode = () =>
  Array.from({ length: 8 }, () => REFERRAL_ALPHABET[randomInt(REFERRAL_ALPHABET.length)]).join("");
