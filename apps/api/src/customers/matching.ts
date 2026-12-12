import { eq, ilike, like, or } from "drizzle-orm";
import type { AnyColumn, SQL } from "drizzle-orm";
import { malaysianMobile } from "../phone.js";
import { normalisePlate } from "../plate.js";

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (ch) => `\\${ch}`);

type Columns = { name: AnyColumn; phone: AnyColumn; plateStartsWith: (prefix: string) => SQL };

// a name anywhere in it, a phone in full or by its digits, or the start of a plate
export function customerMatching(q: string, { name, phone, plateStartsWith }: Columns) {
  const ways: SQL[] = [ilike(name, `%${escapeLike(q)}%`)];
  const mobile = malaysianMobile(q);
  const digits = q.replace(/[\s\-().+]/g, "");
  if (mobile) ways.push(eq(phone, mobile));
  else if (/^\d{4,}$/.test(digits)) ways.push(like(phone, `%${digits}%`));
  const plate = normalisePlate(q);
  if (plate.length >= 2) ways.push(plateStartsWith(plate));
  return or(...ways);
}
