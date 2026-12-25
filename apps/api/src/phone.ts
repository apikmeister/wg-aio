// +601100001001 -> 011-•••• 1001, the local way the web app shows numbers; lists never get the full number
export function maskPhone(phone: string) {
  const last = phone.slice(-4);
  if (!phone.startsWith("+60")) return `${phone.slice(0, 3)} •••• ${last}`;
  // mobiles (01x) and Sabah and Sarawak (08x) have a 3-digit prefix, the rest of the landlines 2
  const prefix = /^[18]/.test(phone.slice(3)) ? 2 : 1;
  return `0${phone.slice(3, 3 + prefix)}-•••• ${last}`;
}

// 011-0000 1001, 60110000 1001 or +60 11-0000 1001 -> +601100001001; anything else isn't a Malaysian mobile
export function malaysianMobile(typed: string) {
  const digits = typed.replace(/[\s\-().]/g, "");
  const e164 = digits.startsWith("+") ? digits : digits.startsWith("60") ? `+${digits}` : `+6${digits}`;
  return /^\+601\d{8,9}$/.test(e164) ? e164 : undefined;
}
