// +601100001001 -> +60 11-•••• 1001; lists never get the full number
export function maskPhone(phone: string) {
  const last = phone.slice(-4);
  return phone.startsWith("+60") ? `+60 ${phone.slice(3, 5)}-•••• ${last}` : `${phone.slice(0, 3)} •••• ${last}`;
}

// 011-0000 1001, 60110000 1001 or +60 11-0000 1001 -> +601100001001; anything else isn't a Malaysian mobile
export function malaysianMobile(typed: string) {
  const digits = typed.replace(/[\s\-().]/g, "");
  const e164 = digits.startsWith("+") ? digits : digits.startsWith("60") ? `+${digits}` : `+6${digits}`;
  return /^\+601\d{8,9}$/.test(e164) ? e164 : undefined;
}
