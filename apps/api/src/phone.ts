// +601100001001 -> +60 11-•••• 1001; lists never get the full number
export function maskPhone(phone: string) {
  const last = phone.slice(-4);
  return phone.startsWith("+60") ? `+60 ${phone.slice(3, 5)}-•••• ${last}` : `${phone.slice(0, 3)} •••• ${last}`;
}
