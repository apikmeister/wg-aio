"use client";

import Link from "next/link";
import { buttonVariants } from "@heroui/styles";
import { useLocale, useTranslations } from "next-intl";
import { ProblemState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import type { ClubBranch } from "@/lib/club";
import { formatRm } from "@/lib/format";
import { memberQuotationState } from "@/lib/quotations";
import type { ClubQuotationRequest } from "@/lib/quotations";
import { QuotationRequestHeader, branchLabel, useQuotationNames, useQuotationRequests, vehicleLabel } from "./shared";

export function MyQuotations() {
  const t = useTranslations("club.quotations");
  const tStates = useTranslations("states");
  const requests = useQuotationRequests();
  const names = useQuotationNames();

  let body;
  if (requests.isError) {
    body = <ProblemState error={requests.error} onRetry={() => void requests.refetch()} />;
  } else if (!requests.data) {
    body = <PageSkeleton label={tStates("loading")} rows={3} />;
  } else if (requests.data.requests.length === 0) {
    body = <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />;
  } else {
    body = (
      <ul aria-label={t("listLabel")} className="flex flex-col gap-2">
        {requests.data.requests.map((r) => (
          <li key={r.id}>
            <QuotationCard
              request={r}
              vehicle={vehicleLabel(names.vehicles.data?.vehicles, r.vehicleId)}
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

function QuotationCard({
  request,
  vehicle,
  branches,
}: {
  request: ClubQuotationRequest;
  vehicle: string;
  branches: ClubBranch[] | undefined;
}) {
  const locale = useLocale();
  return (
    <Link
      href={`/quotes/${request.id}`}
      className="flex flex-col gap-1.5 rounded-[var(--radius)] border border-border bg-surface p-4 hover:border-accent"
    >
      <QuotationRequestHeader
        request={request}
        state={memberQuotationState(request)}
        vehicle={vehicle}
        branch={branchLabel(branches, request.branchId, locale)}
        heading="p"
      />
      {request.quotation && (
        <p className="wg-display font-bold tabular-nums">{formatRm(request.quotation.totalSen, locale)}</p>
      )}
    </Link>
  );
}
