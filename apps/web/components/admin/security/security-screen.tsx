"use client";

import { useId, useState } from "react";
import type { ReactNode } from "react";
import { Button, Chip } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Panel } from "@/components/jobs/panel";
import { QueryState, ScreenProblem } from "@/components/problem-state";
import { CardsSkeleton } from "@/components/states";
import { SuccessBox } from "@/components/success-box";
import { deviceName } from "@/lib/device-name";
import { api, dataOrThrow } from "@/lib/api/browser";
import type { Json } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";

type Security = Json<"/api/admin/security", "get">;
type Event = Security["events"][number];
type Lockout = Security["lockouts"][number];
type Session = Security["sessions"][number];
type Site = Session["site"];

export const SECURITY_KEY = ["admin", "security"] as const;
const SITES: Site[] = ["admin", "club"];

export function SecurityScreen() {
  const t = useTranslations("security");
  const tStates = useTranslations("states");
  const security = useQuery({
    queryKey: SECURITY_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/admin/security")),
  });
  return (
    <div className="flex w-full max-w-3xl flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      {security.data ? (
        <Loaded security={security.data} />
      ) : (
        <QueryState
          query={security}
          skeleton={<CardsSkeleton label={tStates("loading")} heights={["h-32", "h-32", "h-40", "h-24", "h-40"]} />}
        />
      )}
    </div>
  );
}

function Loaded({ security }: { security: Security }) {
  const t = useTranslations("security");
  return (
    <>
      <Sessions sessions={security.sessions} />
      <Panel title={t("recent")} live={false}>
        <Events events={security.events} empty={t("noEvents")} />
      </Panel>
      <Panel title={t("lockouts")} body={t("lockoutsLead")} live={false}>
        <Lockouts lockouts={security.lockouts} />
      </Panel>
      <Baseline baseline={security.baseline} />
    </>
  );
}

function Events({ events, empty }: { events: Event[]; empty: string }) {
  const t = useTranslations("security");
  const tKind = useTranslations("audit.actions.auth");
  const tApp = useTranslations("app");
  const locale = useLocale();
  if (events.length === 0) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ul className="flex flex-col divide-y divide-separator">
      {events.map((e) => (
        <li key={e.id} className="flex flex-col gap-0.5 py-2.5 first:pt-0 last:pb-0">
          <span className="flex flex-wrap items-baseline gap-x-3">
            <span className="font-semibold">{tKind(e.kind)}</span>
            <span className="break-words">{e.login ? (e.login.name ?? t("unnamed")) : t("noLogin")}</span>
          </span>
          <span className="text-xs text-muted tabular-nums">
            {e.site ? `${tApp(e.site)} · ${formatMyt(e.at, locale)}` : formatMyt(e.at, locale)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Lockouts({ lockouts }: { lockouts: Lockout[] }) {
  const t = useTranslations("security");
  const tApp = useTranslations("app");
  const locale = useLocale();
  if (lockouts.length === 0) return <p className="text-sm text-muted">{t("noLockouts")}</p>;
  return (
    <ul className="flex flex-col divide-y divide-separator">
      {lockouts.map((l) => {
        const when = [
          ...(l.site ? [tApp(l.site)] : []),
          formatMyt(l.at, locale),
          t("unlocksAt", { time: formatMyt(l.until, locale, "time") }),
        ];
        return (
          <li key={l.id} className="flex flex-col gap-0.5 py-2.5 first:pt-0 last:pb-0">
            <span className="font-semibold break-words">{l.login ? (l.login.name ?? t("unnamed")) : t("noLogin")}</span>
            <span className="text-sm">{t(`scope.${l.scope}`)}</span>
            <span className="text-xs text-muted tabular-nums">{when.join(" · ")}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Sessions({ sessions }: { sessions: Session[] }) {
  const t = useTranslations("security");
  const tApp = useTranslations("app");
  const queryClient = useQueryClient();
  const [ended, setEnded] = useState<string | null>(null);
  // ending someone's session takes a second tap, so a slip doesn't sign them out
  const [asking, setAsking] = useState<string | null>(null);

  const revoke = useMutation({
    mutationFn: async (s: Session) => {
      await dataOrThrow(api.POST("/api/admin/sessions/{id}/revoke", { params: { path: { id: s.id } } }));
      return s;
    },
    onMutate: () => setEnded(null),
    onSuccess: (s) => {
      setAsking(null);
      setEnded(t("ended", { name: s.login.name ?? t("unnamed"), site: tApp(s.site) }));
    },
    // gone or not, the list should say what's open now
    onSettled: () => void queryClient.invalidateQueries({ queryKey: SECURITY_KEY }),
  });

  return (
    <>
      {ended && (
        <SuccessBox title={t("endedTitle")}>
          <p>{ended}</p>
        </SuccessBox>
      )}
      <ScreenProblem error={revoke.error} messages="security" />
      {SITES.map((site) => {
        const people = byPerson(sessions.filter((s) => s.site === site));
        return (
          <Panel key={site} title={t("activeOn", { site: tApp(site) })} live={false}>
            {people.length === 0 ? (
              <p className="text-sm text-muted">{t("noSessions")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {people.map((own) => (
                  <Person key={own[0]!.login.id} sessions={own}>
                    {own.map((s) => (
                      <SessionRow
                        key={s.id}
                        session={s}
                        asking={asking === s.id}
                        busy={revoke.isPending}
                        pending={revoke.isPending && revoke.variables?.id === s.id}
                        onAsk={() => setAsking(s.id)}
                        onKeep={() => setAsking(null)}
                        onEnd={() => revoke.mutate(s)}
                      />
                    ))}
                  </Person>
                ))}
              </ul>
            )}
          </Panel>
        );
      })}
    </>
  );
}

// one card per person, their devices inside it, in the order the server sent them
const byPerson = (sessions: Session[]) => {
  const people = new Map<string, Session[]>();
  for (const s of sessions) people.set(s.login.id, [...(people.get(s.login.id) ?? []), s]);
  return [...people.values()];
};

function Person({ sessions, children }: { sessions: Session[]; children: ReactNode }) {
  const t = useTranslations("security");
  const tRoles = useTranslations("roles");
  const { login } = sessions[0]!;
  const name = login.name ?? t("unnamed");
  const who = login.role ? tRoles(login.role) : t("customer");
  return (
    <li className="flex flex-col gap-2 rounded-[var(--radius)] border border-border p-3">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 className="font-semibold break-words">{name}</h3>
        <span className="text-sm text-muted">{who}</span>
        {sessions.length > 1 && (
          <span className="text-sm text-muted">· {t("devices", { count: sessions.length })}</span>
        )}
      </div>
      <ul className="flex flex-col divide-y divide-separator">{children}</ul>
    </li>
  );
}

function SessionRow({
  session: s,
  asking,
  busy,
  pending,
  onAsk,
  onKeep,
  onEnd,
}: {
  session: Session;
  asking: boolean;
  busy: boolean;
  pending: boolean;
  onAsk: () => void;
  onKeep: () => void;
  onEnd: () => void;
}) {
  const t = useTranslations("security");
  const locale = useLocale();
  const name = s.login.name ?? t("unnamed");
  const device = deviceName(s.device, (browser, os) => t("device", { browser, os })) ?? t("unknownDevice");
  return (
    <li className="flex flex-col gap-2 py-2 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm break-words">{device}</p>
          {s.current && (
            <Chip size="sm" variant="soft" color="accent">
              {t("thisSession")}
            </Chip>
          )}
        </div>
        <p className="text-xs text-muted tabular-nums">
          {t("times", { signedIn: formatMyt(s.createdAt, locale), lastSeen: formatMyt(s.lastSeenAt, locale) })}
        </p>
      </div>
      {/* signing out is how this session ends, so it gets no button */}
      {!s.current &&
        (asking ? (
          <div role="group" aria-label={t("confirmFor", { name, device })} className="flex flex-col gap-2 sm:items-end">
            <p className="text-sm font-medium">{t("confirm", { name })}</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="danger" size="sm" isDisabled={busy} isPending={pending} onPress={onEnd}>
                {t("confirmEnd")}
              </Button>
              <Button variant="tertiary" size="sm" isDisabled={pending} onPress={onKeep}>
                {t("keep")}
              </Button>
            </div>
          </div>
        ) : (
          <Button
            variant="outline"
            size="sm"
            className="shrink-0 self-start sm:self-center"
            aria-label={t("revokeFor", { name, device })}
            isDisabled={busy}
            onPress={onAsk}
          >
            {t("revoke")}
          </Button>
        ))}
    </li>
  );
}

function Baseline({ baseline: b }: { baseline: Security["baseline"] }) {
  const t = useTranslations("security.baseline");
  const tSecurity = useTranslations("security");
  const reauthId = useId();
  const lines = [
    t("password", { length: b.passwordMinLength }),
    t("lockout", {
      attempts: b.signInLockout.attempts,
      addressAttempts: b.signInLockout.addressAttempts,
      minutes: b.signInLockout.minutes,
    }),
    t("otp", { digits: b.otp.digits, minutes: b.otp.expiryMinutes, attempts: b.otp.attempts }),
    t("club", { days: b.sessions.clubDays }),
    t("admin", { hours: b.sessions.adminHours, idle: b.sessions.adminIdleMinutes }),
  ];
  return (
    <Panel title={tSecurity("baselineTitle")} body={tSecurity("baselineLead")} live={false}>
      <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm marker:text-muted">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
        <li>
          <span id={reauthId}>{t("reauth", { minutes: b.reauth.minutes })}</span>
          <ul aria-labelledby={reauthId} className="mt-1 flex list-[circle] flex-col gap-1 pl-5">
            {b.reauth.actions.map((action) => (
              <li key={action}>{t(`reauthFor.${action}`, { limit: b.reauth.adjustmentsOver })}</li>
            ))}
          </ul>
        </li>
      </ul>
    </Panel>
  );
}
