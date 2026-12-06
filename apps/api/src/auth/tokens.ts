import { createHash, createHmac, randomBytes, randomInt } from "node:crypto";

export const newToken = () => randomBytes(32).toString("base64url");
export const sha256 = (value: string) => createHash("sha256").update(value).digest();
export const keyed = (secret: string, value: string) => createHmac("sha256", secret).update(value).digest();

export const newOtpCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0");

// no 0/O or 1/I, so it reads out loud
const REFERRAL_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const newReferralCode = () =>
  Array.from({ length: 8 }, () => REFERRAL_ALPHABET[randomInt(REFERRAL_ALPHABET.length)]).join("");
