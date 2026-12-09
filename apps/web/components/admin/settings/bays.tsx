"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { BranchPicker } from "@/components/admin/branch-picker";
import { QueryState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow, problemFields } from "@/lib/api/browser";
import type { Json } from "@/lib/club";
import type { components } from "@wg/contract/client";
import { AreaSave, AreaScreen, CellField, CellSelect, ScrollTable, TickBox, td, th, useNamed } from "./area";

type View = Json<"/api/admin/settings/bays", "get">;
type Bay = Omit<View["bays"][number], "id"> & { id: string | null };
type BayType = Bay["type"];
// the generated type keeps the row's required id; the server takes null for a new Bay
type Sent = components["schemas"]["BaysSetting"]["bays"];

const KEY = ["admin", "settings", "bays"] as const;
const TYPES: BayType[] = ["wash", "general", "film"];

export function BaysSettings() {
  const t = useTranslations("settings");
  const query = useQuery({ queryKey: KEY, queryFn: () => dataOrThrow(api.GET("/api/admin/settings/bays")) });
  return (
    <AreaScreen area="bays">
      {!query.data ? (
        <QueryState query={query} />
      ) : query.data.branches.length === 0 ? (
        <EmptyState title={t("noBranches")} />
      ) : (
        <BaysForm view={query.data} />
      )}
    </AreaScreen>
  );
}

function BaysForm({ view }: { view: View }) {
  const t = useTranslations("settings");
  const named = useNamed();
  const queryClient = useQueryClient();
  const [branchId, setBranchId] = useState(view.branches[0]!.id);
  const [bays, setBays] = useState<Bay[]>(view.bays);

  const save = useMutation({
    mutationFn: (sent: Bay[]) => dataOrThrow(api.PUT("/api/admin/settings/bays", { body: { bays: sent as Sent } })),
    onSuccess: (saved) => {
      setBays(saved.bays);
      queryClient.setQueryData(KEY, { ...view, bays: saved.bays });
    },
  });
  const invalid = problemFields(
    save.error,
    bays.flatMap((_, i) => [`bays.${i}.code`, `bays.${i}.type`]),
  );
  const change = (i: number, next: Partial<Bay>) =>
    setBays((all) => all.map((b, j) => (j === i ? { ...b, ...next } : b)));
  const add = () => setBays((all) => [...all, { id: null, branchId, code: "", type: "general", active: true }]);

  const branch = view.branches.find((b) => b.id === branchId)!;
  const here = bays.flatMap((b, i) => (b.branchId === branchId ? [{ bay: b, i }] : []));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(bays);
  };

  return (
    <form aria-label={t("areas.bays.title")} onSubmit={submit} noValidate className="flex flex-col gap-4">
      {view.branches.length > 1 && (
        <BranchPicker
          label={t("branch")}
          value={branchId}
          onChange={setBranchId}
          branches={view.branches.map((b) => ({ id: b.id, name: named(b) }))}
        />
      )}
      {here.length === 0 ? (
        <p className="text-sm text-muted">{t("bays.empty")}</p>
      ) : (
        <ScrollTable label={t("bays.table", { branch: named(branch) })}>
          <thead>
            <tr>
              <th scope="col" className={th}>
                {t("bays.code")}
              </th>
              <th scope="col" className={th}>
                {t("bays.type")}
              </th>
              <th scope="col" className={th}>
                {t("bays.active")}
              </th>
            </tr>
          </thead>
          <tbody>
            {here.map(({ bay, i }, n) => (
              <tr key={bay.id ?? `new-${i}`}>
                <td className={td}>
                  <CellField
                    label={t("bays.codeOf", { n: n + 1 })}
                    value={bay.code}
                    onChange={(code) => change(i, { code: code.toUpperCase() })}
                    invalid={invalid.includes(`bays.${i}.code`)}
                  />
                </td>
                <td className={td}>
                  <CellSelect
                    label={t("bays.typeOf", { n: n + 1 })}
                    value={bay.type}
                    options={TYPES.map((type) => ({ value: type, label: t(`bays.types.${type}`) }))}
                    onChange={(type) => change(i, { type })}
                    invalid={invalid.includes(`bays.${i}.type`)}
                  />
                </td>
                <td className={td}>
                  <TickBox
                    label={t("bays.activeOf", { n: n + 1 })}
                    isSelected={bay.active}
                    onChange={(on) => change(i, { active: on })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      )}
      <p className="text-xs text-muted">{t("bays.codeHint")}</p>
      <Button variant="secondary" size="sm" className="self-start" onPress={add}>
        {t("bays.add")}
      </Button>
      <AreaSave area="bays" saving={save} />
    </form>
  );
}
