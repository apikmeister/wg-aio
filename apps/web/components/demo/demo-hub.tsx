"use client";

import { useId } from "react";
import type { ReactNode } from "react";
import { Button, Disclosure, Skeleton } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { PersonaCard, usePersonas } from "@/components/demo/personas";
import type { Persona, PersonaSite } from "@/components/demo/personas";
import { ProblemAlert, ProblemState } from "@/components/problem-state";
import { useProblem } from "@/components/sign-in/shared";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";

type Hop = { site: PersonaSite; persona?: Persona };

// the people the demo story meets, in order: a staff sign-in name or a Customer's phone, as seeded
const STORY = [
  { site: "admin", key: "owner", line: "owner" },
  { site: "club", key: "+601100001001", line: "ahmad" },
  { site: "admin", key: "nadia", line: "nadia" },
  { site: "admin", key: "amir", line: "amir" },
  { site: "admin", key: "siewling", line: "siewling" },
  { site: "admin", key: "marcus", line: "marcus" },
  { site: "club", key: "+601100001002", line: "tan" },
] as const;

const seedKey = (p: Persona) => (p.kind === "staff" ? p.identifier.split("@")[0] : p.phone);

// the staff sign-in page lists the story's staff first, in story order
export function storyStaffFirst(staff: Persona[]) {
  const story = STORY.flatMap((s) => (s.site === "admin" ? staff.filter((p) => seedKey(p) === s.key) : []));
  return { story, rest: staff.filter((p) => !story.includes(p)) };
}

type Group = { id: string; site: PersonaSite; label: string; open: boolean; personas: Persona[] };

// the access cookie belongs to this site, so another site gets a one-use token to trade for its own
export function DemoHub({ origins }: { origins: Record<PersonaSite, string> }) {
  const t = useTranslations("demo");
  const router = useRouter();
  const { problem, clear, fail } = useProblem();
  const storyId = useId();
  const restId = useId();
  const admin = usePersonas("admin");
  const club = usePersonas("club");

  const hop = useMutation({
    mutationFn: async ({ site, persona }: Hop) => {
      const { token } = await dataOrThrow(api.POST("/api/demo/hop", { body: { site } }));
      const query = new URLSearchParams({ t: token, ...(persona ? { persona: persona.id } : {}) });
      return `${origins[site]}/enter/hop?${query}`;
    },
    onMutate: clear,
    onSuccess: (url) => router.push(url),
    onError: fail,
  });
  const busyId = hop.isPending ? hop.variables?.persona?.id : null;

  const failed = [admin, club].find((q) => q.isError);
  let story: ReactNode;
  let rest: Group[] = [];
  if (admin.isPending || club.isPending) {
    story = <StorySkeleton />;
  } else if (failed) {
    story = (
      <ProblemState error={failed.error} onRetry={() => [admin, club].forEach((q) => q.isError && void q.refetch())} />
    );
  } else {
    const all = { admin: admin.data?.personas ?? [], club: club.data?.personas ?? [] };
    const steps = STORY.flatMap((s) => {
      const persona = all[s.site].find((p) => seedKey(p) === s.key);
      return persona ? [{ ...s, persona }] : [];
    });
    const inStory = new Set(steps.map((s) => s.persona.id));
    rest = groupsOf(all, inStory, {
      customers: t("customersTitle"),
      staff: (branch) => t("staffGroup", { branch }),
      headOffice: t("headOffice"),
    });
    story =
      steps.length === 0 ? (
        rest.length === 0 && <EmptyState title={t("noPersonas")} body={t("noPersonasBody")} />
      ) : (
        <ol className="divide-y divide-separator border-y border-separator">
          {steps.map((s, i) => (
            <StoryRow
              key={s.persona.id}
              step={i + 1}
              persona={s.persona}
              line={t(`story.${s.line}`)}
              busy={busyId === s.persona.id}
              onUse={() => hop.mutate({ site: s.site, persona: s.persona })}
            />
          ))}
        </ol>
      );
  }

  return (
    <div className="flex flex-col gap-10">
      <ProblemAlert problem={problem} />
      <div className="flex flex-wrap gap-2">
        {(["admin", "club"] as const).map((site) => (
          <Button
            key={site}
            variant="outline"
            isPending={hop.isPending && hop.variables?.site === site && !hop.variables.persona}
            onPress={() => hop.mutate({ site })}
          >
            {t(site === "admin" ? "openAdmin" : "openClub")}
          </Button>
        ))}
      </div>

      <section aria-labelledby={storyId} className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 id={storyId} className="wg-display text-xl font-semibold">
            {t("storyTitle")}
          </h2>
          <p className="text-sm text-muted">{t("storyLead")}</p>
        </div>
        {story}
      </section>

      {rest.length > 0 && (
        <section aria-labelledby={restId} className="flex flex-col gap-2">
          <h2 id={restId} className="wg-display text-xl font-semibold">
            {t("everyoneElse")}
          </h2>
          <div className="divide-y divide-separator border-y border-separator">
            {rest.map((g) => (
              <Disclosure key={g.id} defaultExpanded={g.open}>
                <Disclosure.Heading level={3}>
                  <Disclosure.Trigger className="flex w-full items-center justify-between gap-3 py-3 text-left font-semibold">
                    <span>
                      {g.label} <span className="font-normal text-muted tabular-nums">{g.personas.length}</span>
                    </span>
                    <Disclosure.Indicator />
                  </Disclosure.Trigger>
                </Disclosure.Heading>
                <Disclosure.Content>
                  <Disclosure.Body className="px-0 pt-1 pb-4">
                    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {g.personas.map((p) => (
                        <li key={p.id} className="min-w-0">
                          <PersonaCard
                            persona={p}
                            picked={false}
                            busy={busyId === p.id}
                            onUse={() => hop.mutate({ site: g.site, persona: p })}
                          />
                        </li>
                      ))}
                    </ul>
                  </Disclosure.Body>
                </Disclosure.Content>
              </Disclosure>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

// Customers first and open, then staff by Branch, head office last
function groupsOf(
  all: Record<PersonaSite, Persona[]>,
  inStory: Set<string>,
  labels: { customers: string; staff: (branch: string) => string; headOffice: string },
): Group[] {
  const groups: Group[] = [];
  const customers = all.club.filter((p) => !inStory.has(p.id));
  if (customers.length > 0) {
    groups.push({ id: "club", site: "club", label: labels.customers, open: true, personas: customers });
  }
  const byBranch = new Map<string, Group>();
  for (const p of all.admin) {
    if (inStory.has(p.id) || p.kind !== "staff") continue;
    const id = p.branch?.code ?? "";
    let g = byBranch.get(id);
    if (!g) {
      g = {
        id: `admin-${id}`,
        site: "admin",
        label: labels.staff(p.branch?.name ?? labels.headOffice),
        open: false,
        personas: [],
      };
      byBranch.set(id, g);
    }
    g.personas.push(p);
  }
  const headOffice = byBranch.get("");
  byBranch.delete("");
  return [...groups, ...byBranch.values(), ...(headOffice ? [headOffice] : [])];
}

function StoryRow({
  step,
  persona,
  line,
  busy,
  onUse,
}: {
  step: number;
  persona: Persona;
  line: string;
  busy: boolean;
  onUse: () => void;
}) {
  const t = useTranslations("demo");
  const tApp = useTranslations("app");
  const tRoles = useTranslations("roles");
  const first = step === 1;
  const enabled = persona.kind === "staff" || persona.enabled;
  const where =
    persona.kind === "staff"
      ? [tApp("admin"), tRoles(persona.role), persona.branch?.name].filter(Boolean).join(" · ")
      : tApp("club");

  return (
    <li className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-start gap-x-3 py-4">
      <span aria-hidden="true" className="pt-0.5 font-semibold tabular-nums text-muted">
        {step}
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="font-semibold break-words">{persona.name}</p>
        <p className="text-xs text-muted">{where}</p>
        <p className="mt-1 text-sm">{line}</p>
      </div>
      <Button
        size="sm"
        variant={first ? "primary" : "secondary"}
        {...(first ? {} : { "aria-label": t("usePersona", { name: persona.name }) })}
        isDisabled={!enabled}
        isPending={busy}
        onPress={onUse}
      >
        {first ? t("startAs", { name: persona.kind === "staff" ? tRoles(persona.role) : persona.name }) : t("use")}
      </Button>
    </li>
  );
}

function StorySkeleton() {
  const tStates = useTranslations("states");
  return (
    <div role="status" aria-label={tStates("loading")} className="flex flex-col gap-3">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-20 w-full rounded-[var(--radius)]" />
      ))}
    </div>
  );
}
