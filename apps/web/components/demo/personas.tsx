"use client";

import { Button, Card, Chip, Skeleton } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ProblemState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";

export type PersonaSite = "club" | "admin";

export function usePersonas(site: PersonaSite, enabled = true) {
  return useQuery({
    queryKey: ["demo", "personas", site],
    enabled,
    queryFn: () => dataOrThrow(api.GET("/api/demo/personas", { params: { query: { site } } })),
  });
}

export type Persona = NonNullable<ReturnType<typeof usePersonas>["data"]>["personas"][number];
export type StaffPersona = Extract<Persona, { kind: "staff" }>;
export type CustomerPersona = Extract<Persona, { kind: "customer" }>;

type Props = {
  site: PersonaSite;
  layout?: "column" | "grid";
  picked?: string | null | undefined;
  busyId?: string | null | undefined;
  onUse: (persona: Persona) => void;
};

export function PersonaList({ site, layout = "column", picked, busyId, onUse }: Props) {
  const t = useTranslations("demo");
  const tStates = useTranslations("states");
  const personas = usePersonas(site);
  const grid = layout === "grid" ? "grid gap-3 sm:grid-cols-2 lg:grid-cols-3" : "flex flex-col gap-2";

  if (personas.isPending) {
    return (
      <div role="status" aria-label={tStates("loading")} className={grid}>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-28 w-full rounded-[var(--radius)]" />
        ))}
      </div>
    );
  }
  if (personas.isError) return <ProblemState error={personas.error} onRetry={() => void personas.refetch()} />;
  if (personas.data.personas.length === 0) return <EmptyState title={t("noPersonas")} body={t("noPersonasBody")} />;

  return (
    <ul className={grid}>
      {personas.data.personas.map((p) => (
        <li key={p.id} className="min-w-0">
          <PersonaCard persona={p} picked={picked === p.id} busy={busyId === p.id} onUse={() => onUse(p)} />
        </li>
      ))}
    </ul>
  );
}

export function PersonaCard({
  persona,
  picked,
  busy,
  onUse,
}: {
  persona: Persona;
  picked: boolean;
  busy: boolean;
  onUse: () => void;
}) {
  const t = useTranslations("demo");
  const tRoles = useTranslations("roles");
  const enabled = persona.kind === "staff" || persona.enabled;
  const detail =
    persona.kind === "staff" ? [tRoles(persona.role), persona.branch?.name].filter(Boolean).join(" · ") : persona.phone;

  return (
    <Card
      className={`h-full gap-2 border border-border p-3 ${picked ? "ring-2 ring-accent" : ""} ${enabled ? "" : "opacity-70"}`}
    >
      <Card.Header className="flex-row items-start justify-between gap-2">
        <div className="min-w-0">
          <Card.Title className="truncate text-sm font-semibold">{persona.name}</Card.Title>
          <p className="truncate text-xs text-muted">{detail}</p>
        </div>
        {picked && (
          <Chip size="sm" color="accent">
            {t("picked")}
          </Chip>
        )}
        {!enabled && (
          <Chip size="sm" variant="soft">
            {t("notYet")}
          </Chip>
        )}
      </Card.Header>
      <Card.Description className="text-xs break-words">{persona.story}</Card.Description>
      <Card.Footer>
        <Button
          size="sm"
          variant={picked ? "primary" : "secondary"}
          isDisabled={!enabled}
          isPending={busy}
          onPress={onUse}
        >
          {t("usePersona", { name: persona.name })}
        </Button>
      </Card.Footer>
    </Card>
  );
}
