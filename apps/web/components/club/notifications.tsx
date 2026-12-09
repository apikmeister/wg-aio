"use client";

import Link from "next/link";
import { Button, Chip } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { dividedList } from "@/components/club/parts";
import { LoadOlder, useCursorPages } from "@/components/load-older";
import { QueryState, ScreenProblem } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { NOTIFICATIONS_KEY } from "@/lib/club";
import type { ClubNotification, NotificationPage } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount } from "@/lib/format";

const page = (cursor: string | undefined) =>
  dataOrThrow(api.GET("/api/club/notifications", { params: { query: cursor ? { cursor } : {} } }));

// where a message leads, when the thing it's about has a page
function targetHref(target: ClubNotification["target"]) {
  if (!target) return null;
  switch (target.type) {
    case "booking":
      return target.id && `/bookings/${target.id}`;
    case "job":
      return target.id && `/jobs/${target.id}`;
    case "vehicle":
      return target.id && `/garage/${target.id}`;
    case "voucher":
      return "/vouchers";
    case "points":
      return "/points";
    case "tier":
      return "/tier";
  }
}

export function NotificationsScreen() {
  const t = useTranslations("club.notifications");
  const tStates = useTranslations("states");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const { query, items } = useCursorPages<NotificationPage, ClubNotification>(
    NOTIFICATIONS_KEY,
    page,
    (p) => p.notifications,
  );
  const refresh = () => queryClient.invalidateQueries({ queryKey: NOTIFICATIONS_KEY });

  const readOne = useMutation({
    mutationFn: (id: string) =>
      dataOrThrow(api.POST("/api/club/notifications/{id}/read", { params: { path: { id } } })),
    onSuccess: refresh,
  });
  const readAll = useMutation({
    mutationFn: () => dataOrThrow(api.POST("/api/club/notifications/read-all")),
    onSuccess: refresh,
  });

  const unread = query.data?.pages[0]?.unread ?? 0;
  const language = query.data?.pages[0]?.language;
  const busy = readOne.isPending || readAll.isPending;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
          {query.data && (
            <p className="text-sm text-muted">
              {unread > 0 ? t("unreadCount", { count: formatCount(unread, locale) }) : t("allRead")}
            </p>
          )}
        </div>
        {unread > 0 && (
          <Button
            variant="secondary"
            size="sm"
            isDisabled={busy}
            isPending={readAll.isPending}
            onPress={() => readAll.mutate()}
          >
            {t("readAll")}
          </Button>
        )}
      </div>
      <ScreenProblem error={readOne.error ?? readAll.error} messages="club.notifications" />
      {!query.data ? (
        <QueryState query={query} skeleton={<PageSkeleton label={tStates("loading")} rows={4} />} />
      ) : items.length === 0 ? (
        <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />
      ) : (
        <>
          <ul aria-label={t("title")} className={dividedList}>
            {items.map((n) => (
              <Row
                key={n.id}
                note={n}
                language={language}
                busy={busy}
                pending={readOne.isPending && readOne.variables === n.id}
                onRead={() => readOne.mutate(n.id)}
              />
            ))}
          </ul>
          <LoadOlder query={query} label={t("older")} />
        </>
      )}
    </>
  );
}

// the text is in the Customer's message language, which can differ from the screen's
function Row({
  note,
  language,
  busy,
  pending,
  onRead,
}: {
  note: ClubNotification;
  language: string | undefined;
  busy: boolean;
  pending: boolean;
  onRead: () => void;
}) {
  const t = useTranslations("club.notifications");
  const locale = useLocale();
  const href = targetHref(note.target);
  const unread = note.readAt === null;
  return (
    <li className="flex flex-col gap-2 p-4">
      <div className="flex items-start justify-between gap-3">
        <p lang={language} className={`min-w-0 text-sm break-words ${unread ? "font-semibold" : "text-muted"}`}>
          {note.text}
        </p>
        {unread && (
          <Chip size="sm" color="accent" variant="soft" className="shrink-0">
            {t("unread")}
          </Chip>
        )}
      </div>
      <p className="text-xs text-muted">{formatMyt(note.createdAt, locale)}</p>
      {(href || unread) && (
        <div className="flex flex-wrap gap-2">
          {href && (
            <Link
              href={href}
              {...(unread ? { onClick: onRead } : {})}
              className={buttonVariants({ variant: "secondary", size: "sm" })}
            >
              {t("open")}
            </Link>
          )}
          {unread && (
            <Button variant="ghost" size="sm" isDisabled={busy} isPending={pending} onPress={onRead}>
              {t("markRead")}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

// on Member Home: the count across every unread message, not just one page
export function Bell() {
  const t = useTranslations("club.notifications");
  const locale = useLocale();
  const count = useQuery({
    queryKey: [...NOTIFICATIONS_KEY, "unread"],
    queryFn: async () =>
      (await dataOrThrow(api.GET("/api/club/notifications", { params: { query: { limit: 1 } } }))).unread,
  });
  const unread = count.data ?? 0;
  return (
    <Link
      href="/notifications"
      aria-label={unread > 0 ? t("bellUnread", { count: formatCount(unread, locale) }) : t("title")}
      className={`${buttonVariants({ variant: "ghost", size: "sm", isIconOnly: true })} relative shrink-0`}
    >
      <BellIcon />
      {unread > 0 && (
        <span
          aria-hidden
          className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold text-accent-foreground tabular-nums"
        >
          {unread > 99 ? "99+" : formatCount(unread, locale)}
        </span>
      )}
    </Link>
  );
}

function BellIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}
