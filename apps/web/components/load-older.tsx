"use client";

import { useState } from "react";
import { Button } from "@heroui/react";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import type { InfiniteData, QueryKey } from "@tanstack/react-query";
import { useTranslations } from "next-intl";

type Cursor = string | undefined;
type Page = { nextCursor?: string | null | undefined };

// a list the server pages newest first, each page naming the cursor for the next
export function useCursorPages<P extends Page, T>(
  queryKey: QueryKey,
  fetchPage: (cursor: string | undefined) => Promise<P>,
  itemsOf: (page: P) => T[],
  options: { keepPrevious?: boolean; refetchInterval?: number } = {},
) {
  const query = useInfiniteQuery<P, Error, InfiniteData<P, Cursor>, QueryKey, Cursor>({
    queryKey,
    initialPageParam: undefined,
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    ...(options.keepPrevious ? { placeholderData: keepPreviousData } : {}),
    refetchInterval: options.refetchInterval ?? false,
  });
  return { query, items: query.data?.pages.flatMap(itemsOf) ?? [] };
}

export function LoadOlder({
  query,
  label,
  pendingLabel = label,
}: {
  query: { hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => unknown };
  label: string;
  pendingLabel?: string;
}) {
  if (!query.hasNextPage) return null;
  return (
    <Button
      variant="outline"
      className="self-center"
      isPending={query.isFetchingNextPage}
      onPress={() => void query.fetchNextPage()}
    >
      {query.isFetchingNextPage ? pendingLabel : label}
    </Button>
  );
}

// the older pages of a list whose first page came inside another response, fetched only when asked
export function useOlderPages<P extends Page, T>(
  queryKey: QueryKey,
  firstCursor: string | null,
  fetchPage: (cursor: string) => Promise<P>,
  itemsOf: (page: P) => T[],
) {
  const [asked, setAsked] = useState(false);
  const query = useInfiniteQuery<P, Error, InfiniteData<P, string>, QueryKey, string>({
    queryKey: [...queryKey, "older", firstCursor],
    initialPageParam: firstCursor ?? "",
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: asked && firstCursor !== null,
  });
  const more = {
    hasNextPage: firstCursor !== null && (query.data ? query.hasNextPage : true),
    isFetchingNextPage: query.isFetching,
    fetchNextPage: () => {
      if (!asked) setAsked(true);
      else if (!query.data) void query.refetch();
      else void query.fetchNextPage();
    },
  };
  return { items: query.data?.pages.flatMap(itemsOf) ?? [], more, failed: query.isError };
}

// under a long history: how much is showing, and the button for the rest
export function OlderFooter({
  shown,
  older,
  label,
}: {
  shown: number;
  older: ReturnType<typeof useOlderPages>;
  label: string;
}) {
  const t = useTranslations("states");
  if (!older.more.hasNextPage) return null;
  return (
    <div className="flex flex-col items-center gap-2 pt-3">
      <p className="text-sm text-muted">{t("showingLatest", { count: shown })}</p>
      {older.failed && (
        <p role="alert" className="text-sm text-danger">
          {t("olderFailed")}
        </p>
      )}
      <LoadOlder query={older.more} label={label} />
    </div>
  );
}
