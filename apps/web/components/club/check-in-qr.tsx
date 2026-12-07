"use client";

import { Skeleton } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { api, dataOrThrow } from "@/lib/api/browser";

// the backend draws the QR; it holds an opaque token only
export function CheckInQr({ bookingId, code }: { bookingId: string; code: string }) {
  const t = useTranslations("club.home");
  const qr = useQuery({
    queryKey: ["club", "qr", bookingId],
    queryFn: () =>
      dataOrThrow(api.GET("/api/club/bookings/{bookingId}/qr", { params: { path: { bookingId } }, parseAs: "text" })),
    staleTime: Infinity,
  });
  if (qr.isPending) return <Skeleton className="size-28 shrink-0 rounded-[var(--radius)]" />;
  if (qr.isError) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- an inline SVG from our own backend
    <img
      src={`data:image/svg+xml,${encodeURIComponent(qr.data)}`}
      alt={t("qrAlt", { code })}
      className="size-28 shrink-0 rounded-md bg-white p-1.5"
    />
  );
}
