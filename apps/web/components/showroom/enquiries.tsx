"use client";

import { Button, Chip } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { QueryState, ScreenProblem } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { formatMyt } from "@/lib/demo-time";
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
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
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
  const close = useMutation({
    mutationFn: () =>
      dataOrThrow(api.POST("/api/admin/showroom/enquiries/{id}/close", { params: { path: { id: enquiry.id } } })),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ENQUIRIES_KEY }),
  });
  const digits = enquiry.phone.replace(/\D/g, "");
  const link = buttonVariants({ variant: "secondary", size: "sm" });
  const when = t(enquiry.wantsTestDrive ? "askedTestDrive" : "asked", {
    date: formatMyt(enquiry.receivedAt, locale),
  });

  return (
    <article
      aria-labelledby={`enquiry-${enquiry.id}`}
      className="flex min-w-0 flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={`enquiry-${enquiry.id}`} className="wg-display text-lg font-semibold break-words">
            {enquiry.name}
          </h2>
          <p className="font-medium break-words">{enquiry.listing.title}</p>
          <p className="text-sm text-muted">{when}</p>
        </div>
        <Chip size="sm" variant="soft" color={enquiry.status === "open" ? "accent" : "default"}>
          {t(`statuses.${enquiry.status}`)}
        </Chip>
      </div>

      <div className="flex flex-wrap gap-2">
        <a href={`tel:${enquiry.phone}`} className={link}>
          {t("call", { phone: enquiry.phone })}
        </a>
        <a href={`https://wa.me/${digits}`} target="_blank" rel="noreferrer" className={link}>
          {t("whatsapp", { phone: enquiry.phone })}
        </a>
        {enquiry.status === "open" && (
          <Button size="sm" variant="ghost" isPending={close.isPending} onPress={() => close.mutate()}>
            {t("close")}
          </Button>
        )}
      </div>
      <ScreenProblem messages="showroom.enquiries" error={close.error} />
    </article>
  );
}
