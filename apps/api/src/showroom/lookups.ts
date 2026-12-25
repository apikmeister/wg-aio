import type { CarFinance, PublicShowroom, Translated } from "@wg/contract";
import { and, asc, eq, gt, ne } from "drizzle-orm";
import type { z } from "zod";
import type { Db } from "../db/client.js";
import { company, listing, reward, vehicle, voucher } from "../db/schema/index.js";

type Reader = Pick<Db, "select">;

export const onPublicSite = and(eq(listing.published, true), ne(listing.status, "draft"));

export const carTitle = (v: Pick<typeof vehicle.$inferSelect, "year" | "make" | "model">) =>
  [v.year, v.make, v.model].filter(Boolean).join(" ");

export async function companyIdByCode(db: Reader, code: "wg_automotives" | "wg_detailing") {
  const [row] = await db.select({ id: company.id }).from(company).where(eq(company.code, code));
  return row!.id;
}

// where buyers call, WhatsApp or visit; nothing until there's both a phone and an address
export async function showroomContact(db: Reader): Promise<z.infer<typeof PublicShowroom> | null> {
  const [seller] = await db.select().from(company).where(eq(company.code, "wg_automotives"));
  if (!seller?.phone || !seller.address) return null;
  return {
    name: seller.displayName,
    phone: seller.phone,
    address: seller.address as z.infer<typeof Translated>,
    mapUrl: seller.mapUrl,
  };
}

// where a car's monthly estimate starts on the public site
export async function showroomFinance(db: Reader): Promise<z.infer<typeof CarFinance>> {
  const [seller] = await db
    .select({ rateBp: company.loanRateBp, downPct: company.loanDownPct, years: company.loanYears })
    .from(company)
    .where(eq(company.code, "wg_automotives"));
  return seller ?? { rateBp: 300, downPct: 10, years: 9 };
}

// a value Voucher of this Customer's that Wheelersgate Automotives takes off a car, with what it's worth
export async function carVouchers(db: Reader, customerId: string, now: Date) {
  const automotives = await companyIdByCode(db, "wg_automotives");
  const rows = await db
    .select({ voucher, name: reward.name })
    .from(voucher)
    .leftJoin(reward, eq(reward.id, voucher.rewardId))
    .where(
      and(
        eq(voucher.customerId, customerId),
        eq(voucher.companyId, automotives),
        eq(voucher.status, "active"),
        gt(voucher.expiresAt, now),
      ),
    )
    .orderBy(asc(voucher.expiresAt), asc(voucher.id));
  return rows.flatMap(({ voucher: v, name }) => {
    const valueSen = (v.covers as { valueSen?: unknown } | null)?.valueSen;
    return typeof valueSen === "number"
      ? [{ id: v.id, name: name as z.infer<typeof Translated> | null, valueSen, expiresAt: v.expiresAt }]
      : [];
  });
}
