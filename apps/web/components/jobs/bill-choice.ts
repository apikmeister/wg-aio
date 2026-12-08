"use client";

import { useState } from "react";
import type { JobBill } from "@/lib/jobs";

const mostPoints = (bill: JobBill, voucherId: string | null) =>
  voucherId ? (bill.vouchers.find((v) => v.id === voucherId)?.maxPoints ?? 0) : bill.maxPoints;

export function useBillChoice() {
  const [choice, setChoice] = useState<{ voucherId: string | null; points: number }>({ voucherId: null, points: 0 });
  return {
    ...choice,
    query: { ...(choice.voucherId ? { voucherId: choice.voucherId } : {}), points: choice.points },
    most: (bill: JobBill) => mostPoints(bill, choice.voucherId),
    setPoints: (points: number) => setChoice((c) => ({ ...c, points })),
    // a Voucher can lower the most Points allowed
    setVoucher: (bill: JobBill, voucherId: string | null) =>
      setChoice((c) => ({ voucherId, points: Math.min(c.points, mostPoints(bill, voucherId)) })),
  };
}

export type BillChoice = ReturnType<typeof useBillChoice>;
