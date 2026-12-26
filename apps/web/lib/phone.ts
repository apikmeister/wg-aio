export const COUNTRY_CODES = ["+60", "+65", "+62", "+66", "+673"] as const;

// shapes what was typed into E.164; the backend still validates it
export function toE164(countryCode: string, local: string): string {
  const digits = local.replace(/\D/g, "").replace(/^0+/, "");
  return `${countryCode}${digits}`;
}

// +601100001001 -> 011-0000 1001, +60312345678 -> 03-1234 5678; anything not Malaysian stays as it is
export function formatPhone(e164: string): string {
  const n = /^\+60(\d{8,10})$/.exec(e164)?.[1];
  if (!n) return e164;
  if (/^1[38]00\d{6}$/.test(n)) return `${n.slice(0, 4)}-${n.slice(4, 6)} ${n.slice(6)}`;
  // mobiles (01x) and Sabah and Sarawak (08x) have a 3-digit prefix, the rest of the landlines 2
  const prefix = /^[18]/.test(n) ? 2 : 1;
  const rest = n.slice(prefix);
  const tail = rest.length === 6 ? 3 : 4;
  return `0${n.slice(0, prefix)}-${rest.slice(0, -tail)} ${rest.slice(-tail)}`;
}

// staff may type an email, a +60 number, or a local 01x number
export function toIdentifier(raw: string): string {
  const value = raw.trim();
  if (value.includes("@")) return value;
  const digits = value.replace(/\D/g, "");
  if (value.startsWith("+") || /^60\d{8,}$/.test(digits)) return `+${digits}`;
  return toE164("+60", digits);
}

// a phone staff typed, as E.164; null unless it's a Malaysian mobile or a full number from elsewhere
export function toPhone(raw: string): string | null {
  if (/[a-z@]/i.test(raw)) return null;
  const phone = toIdentifier(raw);
  return /^\+601\d{8,9}$/.test(phone) || /^\+(?!60)[1-9]\d{7,14}$/.test(phone) ? phone : null;
}
