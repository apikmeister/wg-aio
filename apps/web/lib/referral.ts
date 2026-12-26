// a friend's Referral code, kept on the public site from their link until sign-up
export const REFERRAL_COOKIE = "__Host-wg_ref";
export const REFERRAL_COOKIE_SECONDS = 30 * 24 * 60 * 60;

export function referralCode(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9]{8}$/.test(value) ? value.toUpperCase() : null;
}
