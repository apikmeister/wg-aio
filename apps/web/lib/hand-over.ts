// a phone passed from one screen to the next in memory, so it never sits in the address bar or history
const FRESH_MS = 5 * 60_000;

let held: { phone: string; at: number } | null = null;

export function handOverPhone(phone: string) {
  held = { phone, at: Date.now() };
}

// read as often as a render needs; dropped once the screen has it
export const handedPhone = () => (held && Date.now() - held.at < FRESH_MS ? held.phone : undefined);

export function dropHandedPhone() {
  held = null;
}
