"use client";

import { Skeleton } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { QrImage } from "@/components/club/qr-image";
import { api, dataOrThrow } from "@/lib/api/browser";
import { qrKey } from "@/lib/club";

// the backend draws the QR; it holds an opaque token only
export function CheckInQr({ bookingId, code }: { bookingId: string; code: string }) {
  const t = useTranslations("club.home");
  const qr = useQuery({
    queryKey: qrKey(bookingId),
    queryFn: () =>
      dataOrThrow(api.GET("/api/club/bookings/{bookingId}/qr", { params: { path: { bookingId } }, parseAs: "text" })),
    staleTime: Infinity,
  });
  if (qr.isPending) return <Skeleton className="size-28 shrink-0 rounded-[var(--radius)]" />;
  if (qr.isError) return null;
  return <QrImage svg={qr.data} alt={t("qrAlt", { code })} className="size-28 shrink-0 p-1.5" />;
}
