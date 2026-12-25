"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { QueryState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow, problemFields } from "@/lib/api/browser";
import type { Json } from "@/lib/club";
import { AreaSave, AreaScreen, TickBox, updateAt, useBranchChoice, useNamed, HeldWhile } from "./area";
import type { Change } from "./unsaved";

type View = Json<"/api/admin/settings/branch-services", "get">;
type Offer = View["offers"][number];

const KEY = ["admin", "settings", "branch-services"] as const;

// every Branch gets a row, so one that offers nothing yet can be given Services
const offersOf = (view: Pick<View, "branches" | "offers">): Offer[] =>
  view.branches.map((b) => view.offers.find((o) => o.branchId === b.id) ?? { branchId: b.id, serviceIds: [] });

export function BranchServicesSettings() {
  const t = useTranslations("settings");
  const query = useQuery({
    queryKey: KEY,
    queryFn: () => dataOrThrow(api.GET("/api/admin/settings/branch-services")),
  });
  return (
    <AreaScreen area="branchServices">
      {!query.data ? (
        <QueryState query={query} />
      ) : query.data.branches.length === 0 ? (
        <EmptyState title={t("noBranches")} />
      ) : query.data.services.length === 0 ? (
        <EmptyState title={t("branchServices.empty")} />
      ) : (
        <OffersForm view={query.data} />
      )}
    </AreaScreen>
  );
}

function OffersForm({ view }: { view: View }) {
  const t = useTranslations("settings");
  const named = useNamed();
  const queryClient = useQueryClient();
  const [offers, setOffers] = useState(() => offersOf(view));
  const saved = offersOf(view);
  const changes: Change[] = offers.flatMap((o, n) => {
    const was = saved[n]!.serviceIds;
    const branch = named(view.branches.find((b) => b.id === o.branchId)!);
    return view.services
      .filter((s) => was.includes(s.id) !== o.serviceIds.includes(s.id))
      .map((s) => {
        const on = o.serviceIds.includes(s.id);
        return {
          key: `${o.branchId}:${s.id}`,
          where: branch,
          label: named(s),
          from: t(on ? "branchServices.notOffered" : "branchServices.isOffered"),
          to: t(on ? "branchServices.isOffered" : "branchServices.notOffered"),
        };
      });
  });
  const choice = useBranchChoice(view.branches, [...new Set(changes.map((c) => c.key.split(":")[0]!))]);
  const { branchId } = choice;

  const save = useMutation({
    mutationFn: (sent: Offer[]) =>
      dataOrThrow(api.PUT("/api/admin/settings/branch-services", { body: { offers: sent } })),
    onSuccess: (saved) => {
      setOffers(offersOf({ branches: view.branches, offers: saved.offers }));
      queryClient.setQueryData(KEY, { ...view, offers: saved.offers });
    },
    onError: (error, sent) => choice.showRefused(error, "offers", sent, ["serviceIds"]),
  });
  const i = offers.findIndex((o) => o.branchId === branchId);
  const offer = offers[i]!;
  const invalid = problemFields(save.error, [`offers.${i}.serviceIds`]).length > 0;
  const toggle = (serviceId: string, on: boolean) =>
    setOffers((all) =>
      updateAt(all, i, {
        serviceIds: on ? [...offer.serviceIds, serviceId] : offer.serviceIds.filter((id) => id !== serviceId),
      }),
    );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(offers);
  };

  return (
    <form aria-label={t("areas.branchServices.title")} onSubmit={submit} noValidate className="flex flex-col gap-4">
      <HeldWhile saving={save.isPending}>
        {choice.picker}
        <fieldset
          aria-invalid={invalid || undefined}
          className={`flex min-w-0 flex-col gap-2 rounded-[var(--radius)] border p-3 ${invalid ? "border-danger" : "border-border"}`}
        >
          <legend className="px-1 text-sm font-semibold">
            {t("branchServices.offered", { branch: named(choice.branch) })}
          </legend>
          {view.services.map((s) => (
            <TickBox
              key={s.id}
              label={named(s)}
              isSelected={offer.serviceIds.includes(s.id)}
              onChange={(on) => toggle(s.id, on)}
              showLabel
            />
          ))}
          {invalid && <p className="text-sm text-danger">{t("checkThis")}</p>}
        </fieldset>
      </HeldWhile>
      <AreaSave area="branchServices" saving={save} changes={changes} />
    </form>
  );
}
