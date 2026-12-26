"use client";

import { useId } from "react";
import type { ReactNode } from "react";
import { Disclosure } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { QueryState } from "@/components/problem-state";
import { CardsSkeleton } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { PINNED } from "@/lib/stack";
import type { Pin } from "@/lib/stack";

const PROMISES = ["prices", "people", "record", "safe"] as const;
const PARTS = ["sites", "apps", "postgres", "storage", "runDue"] as const;
const CHECKS = [
  "server",
  "can",
  "schemas",
  "secrets",
  "keys",
  "passwords",
  "lockout",
  "cookies",
  "origin",
  "headers",
  "uploads",
  "audit",
  "logs",
  "gate",
] as const;

function Section({ title, lead, children }: { title: string; lead?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id={id} className="wg-display text-xl font-bold">
          {title}
        </h2>
        {lead && <p className="max-w-prose text-sm text-muted">{lead}</p>}
      </div>
      {children}
    </section>
  );
}

export function HowItsBuilt() {
  const t = useTranslations("howBuilt");
  const tableId = useId();
  const versionOf = (p: Pin) => ("either" in p ? t("either", { a: p.either[0], b: p.either[1] }) : p.version);
  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-2">
        <h1 className="wg-display text-3xl font-bold">{t("title")}</h1>
        <p className="max-w-prose text-muted">{t("lead")}</p>
      </div>
      <Section title={t("promisesTitle")}>
        <ul className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          {PROMISES.map((promise) => (
            <li key={promise} className="flex flex-col gap-1">
              <h3 className="font-semibold">{t(`promises.${promise}.title`)}</h3>
              <p className="text-sm text-pretty text-muted">{t(`promises.${promise}.body`)}</p>
            </li>
          ))}
        </ul>
      </Section>
      <p className="border-t border-separator pt-6 text-sm text-pretty text-muted">{t("technicalNote")}</p>

      <Section title={t("architecture")} lead={t("architectureLead")}>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[var(--radius)] border border-border bg-surface px-4 py-3 font-mono text-xs">
          {t("flow")}
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {PARTS.map((part) => (
            <article
              key={part}
              className="flex flex-col gap-2 rounded-[var(--radius)] border border-border bg-surface p-4 sm:last:col-span-2"
            >
              <h3 className="wg-display text-base font-bold">{t(`parts.${part}.title`)}</h3>
              <p className="text-sm text-muted">{t(`parts.${part}.body`)}</p>
              {part === "runDue" && <code className="self-start font-mono text-xs">POST /api/internal/run-due</code>}
            </article>
          ))}
        </div>
      </Section>

      <Section title={t("checklist")} lead={t("checklistLead")}>
        <Checklist />
      </Section>

      <Section title={t("backups")}>
        <p className="max-w-prose text-sm">{t("backupsBody")}</p>
      </Section>

      <Section title={t("versions")} lead={t("versionsLead")}>
        <Disclosure className="rounded-[var(--radius)] border border-border bg-surface">
          <Disclosure.Heading level={3}>
            <Disclosure.Trigger className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-semibold">
              {t("versionsShow", { count: PINNED.length })}
              <Disclosure.Indicator />
            </Disclosure.Trigger>
          </Disclosure.Heading>
          <Disclosure.Content>
            <Disclosure.Body className="overflow-x-auto border-t border-separator p-0">
              <table aria-labelledby={tableId} className="w-full text-left text-sm">
                <caption id={tableId} className="sr-only">
                  {t("versions")}
                </caption>
                <thead className="border-b border-separator text-xs text-muted">
                  <tr>
                    <th scope="col" className="px-4 py-2 font-semibold">
                      {t("package")}
                    </th>
                    <th scope="col" className="px-4 py-2 font-semibold">
                      {t("version")}
                    </th>
                    <th scope="col" className="px-4 py-2 font-semibold">
                      {t("area")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator">
                  {PINNED.map((p) => (
                    <tr key={p.name}>
                      <td className="px-4 py-2 font-mono text-xs break-all">{p.name}</td>
                      <td className="px-4 py-2 font-mono text-xs tabular-nums">{versionOf(p)}</td>
                      <td className="px-4 py-2 text-xs text-muted">{t(`areas.${p.area}`)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Disclosure.Body>
          </Disclosure.Content>
        </Disclosure>
      </Section>
    </div>
  );
}

// the lockout numbers come from the server, as it enforces them
function Checklist() {
  const t = useTranslations("howBuilt");
  const tStates = useTranslations("states");
  const baseline = useQuery({
    queryKey: ["security-baseline"],
    queryFn: () => dataOrThrow(api.GET("/api/public/security-baseline")),
  });
  if (!baseline.data) {
    return (
      <QueryState query={baseline} skeleton={<CardsSkeleton label={tStates("loading")} heights={["h-64", "h-40"]} />} />
    );
  }
  const { attempts, addressAttempts } = baseline.data.signInLockout;
  const line = (check: (typeof CHECKS)[number]) =>
    check === "lockout" ? t("checks.lockout", { attempts, addressAttempts }) : t(`checks.${check}`);
  return (
    <ul className="flex flex-col gap-2">
      {CHECKS.map((check) => (
        <li key={check} className="flex gap-3 text-sm">
          <svg
            aria-hidden
            viewBox="0 0 20 20"
            className="mt-px size-5 shrink-0 rounded-full bg-accent p-1 text-accent-foreground"
          >
            <path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
          </svg>
          <span>{line(check)}</span>
        </li>
      ))}
    </ul>
  );
}
