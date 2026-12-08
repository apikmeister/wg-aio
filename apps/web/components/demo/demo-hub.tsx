"use client";

import Link from "next/link";
import { Button } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { PersonaList } from "@/components/demo/personas";
import type { Persona, PersonaSite } from "@/components/demo/personas";
import { ProblemAlert } from "@/components/problem-state";
import { useProblem } from "@/components/sign-in/shared";
import { api, dataOrThrow } from "@/lib/api/browser";

type Hop = { site: PersonaSite; persona?: Persona };

// the access cookie belongs to this site, so another site gets a one-use token to trade for its own
export function DemoHub({ origins }: { origins: Record<PersonaSite, string> }) {
  const t = useTranslations("demo");
  const tNav = useTranslations("nav");
  const router = useRouter();
  const { problem, clear, fail } = useProblem();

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

  const section = (site: PersonaSite) => (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="wg-display text-lg font-semibold">{t(site === "admin" ? "staffTitle" : "customersTitle")}</h2>
        <Button
          size="sm"
          variant="outline"
          isPending={hop.isPending && hop.variables?.site === site && !hop.variables.persona}
          onPress={() => hop.mutate({ site })}
        >
          {t(site === "admin" ? "openAdmin" : "openClub")}
        </Button>
      </div>
      <PersonaList site={site} layout="grid" busyId={busyId} onUse={(persona) => hop.mutate({ site, persona })} />
    </section>
  );

  return (
    <div className="flex flex-col gap-8">
      <ProblemAlert problem={problem} />
      {section("admin")}
      {section("club")}
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <Link href="/demo/inbox" className="text-sm font-semibold underline underline-offset-4">
          {t("openInbox")}
        </Link>
        <Link href="/demo/how-its-built" className="text-sm font-semibold underline underline-offset-4">
          {tNav("howItsBuilt")}
        </Link>
      </div>
    </div>
  );
}
