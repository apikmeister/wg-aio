"use client";

import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Chip, Input, Label, TextField } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { QueryState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import type { Json } from "@/lib/club";

export type FoundCustomer = Json<"/api/admin/customers", "get">["customers"][number];

// the server's shortest search
const MIN_QUERY = 2;

export const customerSearchKey = (q: string) => ["admin", "customers", "search", q] as const;

export function useCustomerSearch(q: string) {
  return useQuery({
    queryKey: customerSearchKey(q),
    queryFn: () => dataOrThrow(api.GET("/api/admin/customers", { params: { query: { q } } })),
    enabled: q.length >= MIN_QUERY,
  });
}

export function CustomersScreen({ initialQuery = "" }: { initialQuery?: string }) {
  const t = useTranslations("customers");
  const router = useRouter();
  const [typed, setTyped] = useState(initialQuery);
  const [q, setQ] = useState(initialQuery.trim());

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = typed.trim();
    setQ(next);
    router.replace(`/customers?${new URLSearchParams({ q: next })}`);
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      <SearchForm label={t("query")} value={typed} onChange={setTyped} onSubmit={submit} />
      {q.length >= MIN_QUERY && <Results q={q} />}
    </div>
  );
}

export function SearchForm({
  label,
  value,
  onChange,
  onSubmit,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: (e: FormEvent) => void;
}) {
  const t = useTranslations("customers");
  return (
    <form role="search" onSubmit={onSubmit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <TextField value={value} onChange={onChange} className="min-w-0 flex-1">
        <Label>{label}</Label>
        <Input type="search" variant="secondary" autoComplete="off" />
      </TextField>
      <Button type="submit" variant="primary" isDisabled={value.trim().length < MIN_QUERY}>
        {t("search")}
      </Button>
    </form>
  );
}

function Results({ q }: { q: string }) {
  const t = useTranslations("customers");
  const tStates = useTranslations("states");
  const found = useCustomerSearch(q);
  if (!found.data) return <QueryState query={found} skeleton={<PageSkeleton label={tStates("loading")} rows={3} />} />;
  if (found.data.customers.length === 0) return <EmptyState title={t("noResults")} body={t("noResultsBody", { q })} />;
  return (
    <ul aria-label={t("found")} className="flex flex-col gap-2">
      {found.data.customers.map((c) => (
        <li key={c.id}>
          <FoundRow customer={c} />
        </li>
      ))}
    </ul>
  );
}

export function FoundRow({ customer: c, action }: { customer: FoundCustomer; action?: ReactNode }) {
  const t = useTranslations("customers");
  const tTier = useTranslations("club.tiers");
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-[var(--radius)] border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={`/customers/${c.id}`} className="wg-display text-lg font-bold break-words hover:underline">
          {c.name}
        </Link>
        <Chip size="sm" variant="soft">
          {tTier(c.tier)}
        </Chip>
      </div>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <span className="tabular-nums">{c.phone}</span>
        {c.plates.map((p) => (
          <span key={p} className="font-mono">
            {p}
          </span>
        ))}
      </p>
      {c.mergedInto && (
        <p className="text-sm text-muted">
          {t.rich("mergedInto", {
            name: c.mergedInto.name,
            link: (chunks) => (
              <Link href={`/customers/${c.mergedInto!.id}`} className="font-semibold text-foreground underline">
                {chunks}
              </Link>
            ),
          })}
        </p>
      )}
      {action}
    </div>
  );
}
