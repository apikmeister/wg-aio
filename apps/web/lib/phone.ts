// country codes offered on the Member sign-in, +60 first
export const COUNTRY_CODES = ["+60", "+65", "+62", "+66", "+673"] as const;

// shapes what was typed into E.164; the backend still validates it
export function toE164(countryCode: string, local: string): string {
  const digits = local.replace(/\D/g, "").replace(/^0+/, "");
  return `${countryCode}${digits}`;
}

// staff may type an email, a +60 number, or a local 01x number
export function toIdentifier(raw: string): string {
  const value = raw.trim();
  if (value.includes("@")) return value;
  const digits = value.replace(/\D/g, "");
  if (value.startsWith("+") || /^60\d{8,}$/.test(digits)) return `+${digits}`;
  return toE164("+60", digits);
}
