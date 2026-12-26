"use client";

import { useId, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Chip, Input, Label, TextField } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { SEARCH_MIN } from "@wg/contract/client";
import { SEARCH_KEY } from "@/components/admin/customers/keys";
import { useTodayBoard } from "@/components/check-in/arrivals";
import { Plate } from "@/components/plate";
import { useBranches } from "@/components/staff/queries";
import { QueryState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { branchName, byStart } from "@/lib/board";
import type { AdminBranch } from "@/lib/board";
import type { Json } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";

export type FoundCustomer = Json<"/api/admin/customers", "get">["customers"][number];

export function useCustomerSearch(q: string) {
  return useQuery({
    queryKey: [...SEARCH_KEY, q],
    queryFn: () => dataOrThrow(api.GET("/api/admin/customers", { params: { query: { q } } })),
    enabled: q.length >= SEARCH_MIN,
  });
}

export function CustomersScreen({ initialQuery = "" }: { initialQuery?: string }) {
  const t = useTranslations("customers");
  const router = useRouter();
  const [q, setQ] = useState(initialQuery.trim());

  const search = (next: string) => {
    setQ(next);
    router.replace(`/customers?${new URLSearchParams({ q: next })}`);
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      <SearchForm label={t("query")} initial={initialQuery} onSearch={search} />
      {q.length >= SEARCH_MIN ? <Results q={q} /> : <TodaysCustomers />}
    </div>
  );
}

export function SearchForm({
  label,
  initial = "",
  onSearch,
}: {
  label: string;
  initial?: string;
  onSearch: (q: string) => void;
}) {
  const t = useTranslations("customers");
  const [value, setValue] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (value.trim().length >= SEARCH_MIN) onSearch(value.trim());
  };
  return (
    <form role="search" onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
      <TextField value={value} onChange={setValue} className="min-w-0 flex-1">
        <Label>{label}</Label>
        <Input type="search" autoComplete="off" />
      </TextField>
      <Button type="submit" variant="secondary" isDisabled={value.trim().length < SEARCH_MIN}>
        {t("search")}
      </Button>
    </form>
  );
}

// before a search: the people booked in or waiting today, as the likeliest ones to look up
function TodaysCustomers() {
  const branches = useBranches();
  if (!branches.data) return null;
  return branches.data.branches.map((b) => <TodayAt key={b.id} branch={b} />);
}

type Seen = { id: string; name: string; plate: string | null; start: string | null };

function TodayAt({ branch }: { branch: AdminBranch }) {
  const t = useTranslations("customers");
  const locale = useLocale();
  const id = useId();
  const board = useTodayBoard(branch.id);
  if (!board.data) return null;
  const seen = new Map<string, Seen>();
  // a no-show never came in
  for (const item of board.data.bays.flatMap((b) => b.items).sort(byStart)) {
    if (item.status !== "no_show" && item.customer.id && !seen.has(item.customer.id))
      seen.set(item.customer.id, {
        id: item.customer.id,
        name: item.customer.name,
        plate: item.vehicle.plate,
        start: item.start,
      });
  }
  for (const q of board.data.queue) {
    if (q.customer.id && !seen.has(q.customer.id))
      seen.set(q.customer.id, { id: q.customer.id, name: q.customer.name, plate: q.vehicle.plate, start: null });
  }
  if (seen.size === 0) return null;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="text-sm font-semibold text-muted">
        {t("todayAt", { branch: branchName(branch, locale) })}
      </h2>
      <ul aria-labelledby={id} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {[...seen.values()].map((c) => (
          <li key={c.id}>
            <Link
              href={`/customers/${c.id}`}
              className="flex items-center justify-between gap-3 rounded-[var(--radius)] border border-border bg-surface px-4 py-3 hover:bg-default"
            >
              <span className="min-w-0 font-semibold break-words">{c.name}</span>
              <span className="flex shrink-0 items-center gap-2 text-sm text-muted tabular-nums">
                {c.plate && <Plate>{c.plate}</Plate>}
                {c.start ? formatMyt(c.start, locale, "time") : t("waiting")}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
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

// a line naming the record this one was merged into, linked
export function MergedInto({
  message,
  to,
}: {
  message: "mergedInto" | "mergedBody";
  to: { id: string; name: string };
}) {
  const t = useTranslations("customers");
  return t.rich(message, {
    name: to.name,
    link: (chunks) => (
      <Link href={`/customers/${to.id}`} className="relative z-10 font-semibold text-foreground underline">
        {chunks}
      </Link>
    ),
  });
}

export function FoundRow({ customer: c, action }: { customer: FoundCustomer; action?: ReactNode }) {
  const tTier = useTranslations("club.tiers");
  return (
    <div className="relative flex min-w-0 flex-col gap-1 rounded-[var(--radius)] border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href={`/customers/${c.id}`}
          className={`wg-display text-lg font-bold break-words hover:underline ${action ? "" : "after:absolute after:inset-0"}`}
        >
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
          <MergedInto message="mergedInto" to={c.mergedInto} />
        </p>
      )}
      {action}
    </div>
  );
}
