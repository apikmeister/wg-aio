"use client";

import { Button } from "@heroui/react";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import type { InfiniteData, QueryKey } from "@tanstack/react-query";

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
