"use client";

import { Chip } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { api, dataOrThrow } from "@/lib/api/browser";
import { isOwned, localName, vehicleName } from "@/lib/club";
import type { ClubBranch, GarageVehicle } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { QUOTATIONS_KEY, coverageLine } from "@/lib/quotations";
import type { ClubQuotationRequest, MemberQuotationState } from "@/lib/quotations";

type Tone = "default" | "accent" | "success" | "warning" | "danger";
type Presentation = {
  tone: Tone;
  // a note above the Quotation, and how loud it is
  note?: { key: string; status: "default" | "success" | "warning" };
  // what stands in for a Quotation that hasn't come yet
  waiting?: { title: string; body: string };
};

// how each state looks, in one place; every text takes the Branch's name
export const STATES: Record<MemberQuotationState, Presentation> = {
  waiting: { tone: "default", waiting: { title: "waitingTitle", body: "waitingBody" } },
  inspection: { tone: "default", waiting: { title: "inspectionTitle", body: "inspectionBody" } },
  issued: { tone: "accent" },
  revised: { tone: "accent", note: { key: "revisedNote", status: "default" } },
  accepted: { tone: "success", note: { key: "acceptedNote", status: "success" } },
  declined: { tone: "default", note: { key: "declinedNote", status: "default" } },
  expired: { tone: "warning", note: { key: "expiredNote", status: "warning" } },
  closed: {
    tone: "default",
    note: { key: "closedNote", status: "default" },
    waiting: { title: "states.closed", body: "closedNote" },
  },
};

export function useQuotationRequests() {
  return useQuery({
    queryKey: QUOTATIONS_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/club/quotation-requests")),
  });
}

// the Vehicle and Branch names come from the Member's own lists
export function useQuotationNames() {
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

export function vehicleLabel(vehicles: GarageVehicle[] | undefined, id: string) {
  const found = vehicles?.find((v) => v.id === id);
  if (!found) return "";
  return isOwned(found) ? vehicleName(found) : (found.plate ?? "");
}

export function branchLabel(branches: ClubBranch[] | undefined, id: string, locale: string) {
  const found = branches?.find((b) => b.id === id);
  return found ? localName(found.name, locale) : "";
}

export function QuotationStateChip({ state }: { state: MemberQuotationState }) {
  const t = useTranslations("club.quotations.states");
  return (
    <Chip size="sm" variant="soft" color={STATES[state].tone} data-state={state}>
      {t(state)}
    </Chip>
  );
}

// the Vehicle, where it stands, the Branch and what was asked for: on the list and on the page
export function QuotationRequestHeader({
  request,
  state,
  vehicle,
  branch,
  heading,
}: {
  request: ClubQuotationRequest;
  state: MemberQuotationState;
  vehicle: string;
  branch: string;
  heading: "h1" | "p";
}) {
  const t = useTranslations("club.quotations");
  const locale = useLocale();
  const Heading = heading;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-start justify-between gap-3">
        <Heading
          className={`min-w-0 break-words ${heading === "h1" ? "wg-display text-2xl font-bold" : "font-semibold"}`}
        >
          {vehicle}
        </Heading>
        <QuotationStateChip state={state} />
      </div>
      <p className="text-sm text-muted">
        {[branch, t("asked", { date: formatMyt(request.createdAt, locale, "date") })].filter(Boolean).join(" · ")}
      </p>
      <p className="text-sm break-words">{coverageLine(request, locale)}</p>
    </div>
  );
}
