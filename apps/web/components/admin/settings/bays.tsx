"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { QueryState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow, problemFields } from "@/lib/api/browser";
import type { Json } from "@/lib/club";
import type { components } from "@wg/contract/client";
import {
  AreaSave,
  AreaScreen,
  CellField,
  CellSelect,
  ScrollTable,
  TickBox,
  td,
  th,
  updateAt,
  useBranchChoice,
  useNamed,
  HeldWhile,
} from "./area";
import type { Change } from "./unsaved";

type View = Json<"/api/admin/settings/bays", "get">;
type Bay = Omit<View["bays"][number], "id"> & { id: string | null };
type BayType = Bay["type"];
// the generated type keeps the row's required id; the server takes null for a new Bay
type Sent = components["schemas"]["BaysSetting"]["bays"];

const KEY = ["admin", "settings", "bays"] as const;
const TYPES: BayType[] = ["wash", "general", "film"];
const FIELDS = ["code", "type"];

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
  const [bays, setBays] = useState<Bay[]>(view.bays);
  const showBay = (b: Bay) =>
    [b.code.trim(), t(`bays.types.${b.type}`), t(b.active ? "bays.isActive" : "bays.isInactive")].join(" · ");
  const changes: Change[] = bays.flatMap((b, i) => {
    const was = b.id === null ? undefined : view.bays.find((v) => v.id === b.id);
    const from = was ? showBay(was) : "";
    const to = showBay(b);
    if (from === to) return [];
    const where = named(view.branches.find((x) => x.id === b.branchId)!);
    return [{ key: String(i), where, label: was ? was.code : t("bays.newBay"), from, to }];
  });
  const choice = useBranchChoice(view.branches, [...new Set(changes.map((c) => bays[Number(c.key)]!.branchId))]);
  const { branchId } = choice;

  const save = useMutation({
    mutationFn: (sent: Bay[]) => dataOrThrow(api.PUT("/api/admin/settings/bays", { body: { bays: sent as Sent } })),
    onSuccess: (saved) => {
      setBays(saved.bays);
      queryClient.setQueryData(KEY, { ...view, bays: saved.bays });
    },
    onError: (error, sent) => choice.showRefused(error, "bays", sent, FIELDS),
  });
  const invalid = problemFields(
    save.error,
    bays.flatMap((_, i) => FIELDS.map((f) => `bays.${i}.${f}`)),
  );
  const change = (i: number, next: Partial<Bay>) => setBays((all) => updateAt(all, i, next));
  const add = () => setBays((all) => [...all, { id: null, branchId, code: "", type: "general", active: true }]);

  const here = bays.flatMap((b, i) => (b.branchId === branchId ? [{ bay: b, i }] : []));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(bays);
  };

  return (
    <form aria-label={t("areas.bays.title")} onSubmit={submit} noValidate className="flex flex-col gap-4">
      <HeldWhile saving={save.isPending}>
        {choice.picker}
        {here.length === 0 ? (
          <p className="text-sm text-muted">{t("bays.empty")}</p>
        ) : (
          <ScrollTable label={t("bays.table", { branch: named(choice.branch) })}>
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
                      changed={bay.id === null || view.bays.find((v) => v.id === bay.id)?.code !== bay.code}
                      className="w-28 sm:w-auto"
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
      </HeldWhile>
      <AreaSave area="bays" saving={save} changes={changes} />
    </form>
  );
}
