"use client";

import { useState } from "react";
import { Button, Chip } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { PhoneLinks } from "@/components/phone-links";
import { QueryState, ScreenProblem } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { formatMyt } from "@/lib/demo-time";
import { formatPhone } from "@/lib/phone";
import { ENQUIRIES_KEY } from "@/lib/showroom";
import type { AdminEnquiry } from "@/lib/showroom";

export function EnquiriesScreen() {
  const t = useTranslations("showroom.enquiries");
  const enquiries = useQuery({
    queryKey: ENQUIRIES_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/admin/showroom/enquiries")),
  });

  let body;
  if (!enquiries.data) {
    body = <QueryState query={enquiries} rows={3} />;
  } else if (enquiries.data.enquiries.length === 0) {
    body = <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />;
  } else {
    body = (
      <ul aria-label={t("title")} className="flex flex-col gap-3">
        {enquiries.data.enquiries.map((e) => (
          <li key={e.id}>
            <EnquiryCard enquiry={e} />
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      {body}
    </div>
  );
}

function EnquiryCard({ enquiry }: { enquiry: AdminEnquiry }) {
  const t = useTranslations("showroom.enquiries");
  const locale = useLocale();
  const queryClient = useQueryClient();
  // just handled here, so it can be taken back
  const [handled, setHandled] = useState(false);
  const close = useMutation({
    mutationFn: () =>
      dataOrThrow(api.POST("/api/admin/showroom/enquiries/{id}/close", { params: { path: { id: enquiry.id } } })),
    onSuccess: () => setHandled(true),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ENQUIRIES_KEY }),
  });
  const reopen = useMutation({
    mutationFn: () =>
      dataOrThrow(api.POST("/api/admin/showroom/enquiries/{id}/reopen", { params: { path: { id: enquiry.id } } })),
    onSuccess: () => setHandled(false),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ENQUIRIES_KEY }),
  });
  const when = t(enquiry.wantsTestDrive ? "askedTestDrive" : "asked", {
    date: formatMyt(enquiry.receivedAt, locale),
  });

  return (
    <article
      aria-labelledby={`enquiry-${enquiry.id}`}
      className="flex min-w-0 flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={`enquiry-${enquiry.id}`} className="wg-display text-lg font-semibold break-words">
            {enquiry.name}
          </h2>
          <p className="text-sm text-muted tabular-nums">{formatPhone(enquiry.phone)}</p>
          <p className="font-medium break-words">{enquiry.listing.title}</p>
          <p className="text-sm text-muted">{when}</p>
        </div>
        <Chip size="sm" variant="soft" className="shrink-0" color={enquiry.status === "open" ? "accent" : "default"}>
          {t(`statuses.${enquiry.status}`)}
        </Chip>
      </div>

      <div className="flex flex-wrap gap-2">
        <PhoneLinks phone={enquiry.phone} numberShown />
        {enquiry.status === "open" && (
          <Button size="sm" variant="secondary" isPending={close.isPending} onPress={() => close.mutate()}>
            {t("close")}
          </Button>
        )}
      </div>
      {handled && enquiry.status === "closed" && (
        <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          {t("handled")}
          <Button size="sm" variant="tertiary" isPending={reopen.isPending} onPress={() => reopen.mutate()}>
            {t("undo")}
          </Button>
        </p>
      )}
      <ScreenProblem messages="showroom.enquiries" error={close.error ?? reopen.error} />
    </article>
  );
}
