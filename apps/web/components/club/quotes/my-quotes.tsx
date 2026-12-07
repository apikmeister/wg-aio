"use client";

import Link from "next/link";
import { Chip } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ProblemState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { isOwned, localName, vehicleName } from "@/lib/club";
import type { ClubBranch, GarageVehicle } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatRm } from "@/lib/format";
import { memberQuoteState } from "@/lib/quotes";
import type { ClubQuoteRequest, MemberQuoteState } from "@/lib/quotes";

export const QUOTES_KEY = ["club", "quotes"] as const;

export function useQuoteRequests() {
  return useQuery({
    queryKey: QUOTES_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/club/quotation-requests")),
  });
}

// the car and Branch names come from the Member's own lists
export function useQuoteNames() {
  const vehicles = useQuery({
    queryKey: ["club", "vehicles"],
    queryFn: () => dataOrThrow(api.GET("/api/club/vehicles")),
  });
  const branches = useQuery({
    queryKey: ["club", "branches"],
    queryFn: () => dataOrThrow(api.GET("/api/club/branches")),
  });
  return { vehicles, branches };
}

export function carName(vehicles: GarageVehicle[] | undefined, id: string) {
  const found = vehicles?.find((v) => v.id === id);
  if (!found) return "";
  return isOwned(found) ? vehicleName(found) : (found.plate ?? "");
}

export function branchLabel(branches: ClubBranch[] | undefined, id: string, locale: string) {
  const found = branches?.find((b) => b.id === id);
  return found ? localName(found.name, locale) : "";
}

const TONE: Record<MemberQuoteState, "default" | "accent" | "success" | "warning" | "danger"> = {
  waiting: "default",
  inspection: "default",
  issued: "accent",
  revised: "accent",
  accepted: "success",
  declined: "default",
  expired: "warning",
  closed: "default",
};

export function QuoteStateChip({ state }: { state: MemberQuoteState }) {
  const t = useTranslations("club.quotes.states");
  return (
    <Chip size="sm" variant="soft" color={TONE[state]} data-state={state}>
      {t(state)}
    </Chip>
  );
}

export function MyQuotes() {
  const t = useTranslations("club.quotes");
  const tStates = useTranslations("states");
  const quotes = useQuoteRequests();
  const names = useQuoteNames();

  let body;
  if (quotes.isError) {
    body = <ProblemState error={quotes.error} onRetry={() => void quotes.refetch()} />;
  } else if (!quotes.data) {
    body = <PageSkeleton label={tStates("loading")} rows={3} />;
  } else if (quotes.data.requests.length === 0) {
    body = <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />;
  } else {
    body = (
      <ul aria-label={t("listLabel")} className="flex flex-col gap-2">
        {quotes.data.requests.map((r) => (
          <li key={r.id}>
            <QuoteCard
              request={r}
              car={carName(names.vehicles.data?.vehicles, r.vehicleId)}
              branches={names.branches.data?.branches}
            />
          </li>
        ))}
      </ul>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      <Link href="/quotes/new" className={`${buttonVariants({ variant: "primary" })} self-start`}>
        {t("request")}
      </Link>
      {body}
    </>
  );
}

function QuoteCard({
  request,
  car,
  branches,
}: {
  request: ClubQuoteRequest;
  car: string;
  branches: ClubBranch[] | undefined;
}) {
  const t = useTranslations("club.quotes");
  const locale = useLocale();
  const state = memberQuoteState(request);
  const branch = branchLabel(branches, request.branchId, locale);
  return (
    <Link
      href={`/quotes/${request.id}`}
      className="flex flex-col gap-1.5 rounded-[var(--radius)] border border-border bg-surface p-4 hover:border-accent"
    >
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 font-semibold break-words">{car}</p>
        <QuoteStateChip state={state} />
      </div>
      <p className="text-sm text-muted">
        {[branch, t("asked", { date: formatMyt(request.createdAt, locale, "date") })].filter(Boolean).join(" · ")}
      </p>
      <p className="text-sm break-words">{request.coverage}</p>
      {request.quotation && (
        <p className="wg-display font-bold tabular-nums">{formatRm(request.quotation.totalSen, locale)}</p>
      )}
    </Link>
  );
}
