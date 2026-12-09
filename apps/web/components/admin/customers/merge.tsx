"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Alert, Button, Input, Label, TextField } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { FoundRow, SEARCH_KEY, SearchForm, useCustomerSearch } from "@/components/admin/customers/customers-screen";
import type { FoundCustomer } from "@/components/admin/customers/customers-screen";
import { customerKey } from "@/components/admin/customers/keys";
import type { CustomerProfile } from "@/components/admin/customers/keys";
import { Fact, Facts } from "@/components/facts";
import { Panel } from "@/components/jobs/panel";
import { QueryState, ScreenProblem } from "@/components/problem-state";
import { PageSkeleton } from "@/components/states";
import { SuccessBox } from "@/components/success-box";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { formatCount } from "@/lib/format";

type Pair = { survivorId: string; otherId: string };

const fetchPreview = (pair: Pair) =>
  dataOrThrow(api.GET("/api/admin/customers/merge-preview", { params: { query: pair } }));

type Preview = Awaited<ReturnType<typeof fetchPreview>>;
type Moves = Preview["moves"];
type Side = Preview["survivor"];
type Blocker = Preview["blockers"][number];

const COUNTS = ["vehicles", "bookings", "jobs", "vouchers", "lots", "points", "pendingPoints", "debt"] as const;

// what stands in the way, as the server sent it with a refused merge
const blockersIn = (error: unknown): Blocker[] => {
  const raw = (error as { blockers?: unknown } | null)?.blockers;
  return Array.isArray(raw) ? (raw as Blocker[]) : [];
};

// the record on screen is the one kept; the other is picked by search
export function MergePanel({ profile: p }: { profile: CustomerProfile }) {
  const t = useTranslations("customers");
  const [other, setOther] = useState<FoundCustomer | null>(null);
  const [done, setDone] = useState<{ survivor: string; other: string; moved: Moves } | null>(null);

  return (
    <Panel title={t("mergeTitle")} body={t("mergeBody")} live={false}>
      {done ? (
        <SuccessBox title={t("mergedDoneTitle")}>
          <p>{t("mergedDone", { other: done.other, survivor: done.survivor })}</p>
          <MoveFacts moves={done.moved} />
        </SuccessBox>
      ) : other ? (
        <Confirm
          pair={{ survivorId: p.id, otherId: other.id }}
          onBack={() => setOther(null)}
          onMerged={(preview, moved) => setDone({ survivor: preview.survivor.name, other: preview.other.name, moved })}
        />
      ) : (
        <PickOther survivorId={p.id} onPick={setOther} />
      )}
    </Panel>
  );
}

function PickOther({ survivorId, onPick }: { survivorId: string; onPick: (c: FoundCustomer) => void }) {
  const t = useTranslations("customers");
  const tStates = useTranslations("states");
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const found = useCustomerSearch(q);
  const others = found.data?.customers.filter((c) => c.id !== survivorId) ?? [];

  return (
    <div className="flex flex-col gap-3">
      <SearchForm
        label={t("findOther")}
        value={typed}
        onChange={setTyped}
        onSubmit={(e) => {
          e.preventDefault();
          setQ(typed.trim());
        }}
      />
      {q &&
        (!found.data ? (
          <QueryState query={found} skeleton={<PageSkeleton label={tStates("loading")} rows={2} />} />
        ) : others.length === 0 ? (
          <p className="text-sm text-muted">{t("noResults")}</p>
        ) : (
          <ul aria-label={t("found")} className="flex flex-col gap-2">
            {others.map((c) => (
              <li key={c.id}>
                <FoundRow
                  customer={c}
                  action={
                    <Button size="sm" variant="secondary" className="self-start" onPress={() => onPick(c)}>
                      {t("pick", { name: c.name })}
                    </Button>
                  }
                />
              </li>
            ))}
          </ul>
        ))}
    </div>
  );
}

function Confirm({
  pair,
  onBack,
  onMerged,
}: {
  pair: Pair;
  onBack: () => void;
  onMerged: (preview: Preview, moved: Moves) => void;
}) {
  const t = useTranslations("customers");
  const tStates = useTranslations("states");
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const preview = useQuery({
    queryKey: ["admin", "customers", "merge-preview", pair.survivorId, pair.otherId],
    queryFn: () => fetchPreview(pair),
  });

  const merge = useMutation({
    mutationFn: () =>
      dataOrThrow(api.POST("/api/admin/customers/merge", { body: { ...pair, password, confirmed: true } })),
    onSuccess: (result) => {
      setPassword("");
      for (const queryKey of [customerKey(pair.survivorId), customerKey(pair.otherId), SEARCH_KEY]) {
        void queryClient.invalidateQueries({ queryKey });
      }
      onMerged(preview.data!, result.moved);
    },
  });

  if (!preview.data)
    return <QueryState query={preview} skeleton={<PageSkeleton label={tStates("loading")} rows={3} />} />;
  const pv = preview.data;
  const refused = problemInfo(merge.error).slug === "merge-blocked" ? blockersIn(merge.error) : [];
  const blockers = pv.blockers.length ? pv.blockers : refused;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (password) merge.mutate();
  };

  return (
    <div className="flex flex-col gap-4">
      <Panel title={t("previewTitle", { name: pv.survivor.name })} live={false}>
        <Sides survivor={pv.survivor} other={pv.other} />
        <MoveFacts moves={pv.moves} />
        <p className="text-sm">
          {t(`loginMoves.${pv.moves.login}`, { other: pv.other.name, survivor: pv.survivor.name })}
        </p>
        {pv.moves.emailMoves && <p className="text-sm">{t("emailMoves", { survivor: pv.survivor.name })}</p>}
      </Panel>
      {blockers.length > 0 ? (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{t("blockedTitle")}</Alert.Title>
            {blockers.map((b) => (
              <Alert.Description key={`${b.reason}-${b.customerId}`}>
                {t(`blockers.${b.reason}`, { name: b.customerId === pv.other.id ? pv.other.name : pv.survivor.name })}
              </Alert.Description>
            ))}
          </Alert.Content>
        </Alert>
      ) : (
        <form aria-label={t("confirmMerge")} onSubmit={submit} noValidate className="flex flex-col gap-3">
          <Alert status="warning">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>{t("warningTitle")}</Alert.Title>
              <Alert.Description>
                {t("warning", { other: pv.other.name, survivor: pv.survivor.name })}
              </Alert.Description>
            </Alert.Content>
          </Alert>
          <TextField value={password} onChange={setPassword} className="max-w-sm">
            <Label>{t("password")}</Label>
            <Input type="password" autoComplete="current-password" />
          </TextField>
          <ScreenProblem error={merge.error} messages="customers" />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="danger" isDisabled={!password} isPending={merge.isPending}>
              {t("confirmMerge")}
            </Button>
          </div>
        </form>
      )}
      <Button variant="ghost" className="self-start" onPress={onBack}>
        {t("pickAnother")}
      </Button>
    </div>
  );
}

function Sides({ survivor, other }: { survivor: Side; other: Side }) {
  const t = useTranslations("customers");
  const tTier = useTranslations("club.tiers");
  const line = (s: Side) => t("side", { name: s.name, phone: s.phone, tier: tTier(s.tier) });
  return (
    <dl className="grid gap-2 sm:grid-cols-2">
      <div className="flex min-w-0 flex-col">
        <dt className="text-xs text-muted">{t("kept")}</dt>
        <dd className="font-medium break-words">{line(survivor)}</dd>
      </div>
      <div className="flex min-w-0 flex-col">
        <dt className="text-xs text-muted">{t("mergedIn")}</dt>
        <dd className="font-medium break-words">{line(other)}</dd>
      </div>
    </dl>
  );
}

function MoveFacts({ moves }: { moves: Moves }) {
  const t = useTranslations("customers.moves");
  const locale = useLocale();
  return (
    <Facts>
      {COUNTS.map((k) => (
        <Fact key={k} label={t(k)}>
          {formatCount(moves[k], locale)}
        </Fact>
      ))}
    </Facts>
  );
}
