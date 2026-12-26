"use client";

import { useId, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Button, Chip, Disclosure, Label, SearchField } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { PhoneLinks } from "@/components/phone-links";
import { ProblemState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { StatusTabs } from "@/components/status-tabs";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { branchName, mytDay } from "@/lib/board";
import type { AdminBranch } from "@/lib/board";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatRm } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import { photoLinkQuery } from "@/lib/photo-links";
import { inboxKey, inboxStatus, matchesRequest } from "@/lib/quotation-inbox";
import { coverageLine } from "@/lib/quotations";
import type { InboxRequest, InboxStatus } from "@/lib/quotation-inbox";
import { QuotationForm, VisitForm } from "./forms";

export function QuotationsScreen({ branch }: { branch?: string | undefined }) {
  const t = useTranslations("quotations");
  const branches = useQuery({
    queryKey: ["admin", "branches"],
    queryFn: () => dataOrThrow(api.GET("/api/admin/branches")),
  });
  const clock = useQuery({ queryKey: ["clock"], queryFn: () => dataOrThrow(api.GET("/api/public/clock")) });

  const failed = [branches, clock].find((q) => q.isError);
  let body;
  if (failed) {
    body = <ProblemState error={failed.error} onRetry={() => void failed.refetch()} />;
  } else if (!branches.data || !clock.data) {
    body = <PageSkeleton label={t("loading")} rows={3} />;
  } else {
    // Quotations are for PPF and window film, so only the Branches with a Film Bay
    const films = branches.data.branches.filter((b) => b.doesFilm);
    const chosen = films.find((b) => b.id === branch) ?? films[0];
    body = chosen ? (
      <Inbox branches={films} branch={chosen} today={mytDay(clock.data.now)} />
    ) : (
      <EmptyState title={t("noFilmBranch")} />
    );
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      {body}
    </>
  );
}

function Inbox({ branches, branch, today }: { branches: AdminBranch[]; branch: AdminBranch; today: string }) {
  const t = useTranslations("quotations");
  const locale = useLocale();
  const inbox = useQuery({
    queryKey: inboxKey(branch.id),
    queryFn: () =>
      dataOrThrow(api.GET("/api/admin/quotation-requests", { params: { query: { branchId: branch.id } } })),
  });
  const link = buttonVariants({ variant: "secondary", size: "sm" });

  let body;
  if (inbox.isError) {
    body =
      problemInfo(inbox.error).slug === "forbidden" ? (
        <EmptyState title={t("refused")} />
      ) : (
        <ProblemState error={inbox.error} onRetry={() => void inbox.refetch()} />
      );
  } else if (!inbox.data) {
    body = <PageSkeleton label={t("loading")} rows={3} />;
  } else if (inbox.data.requests.length === 0) {
    body = <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />;
  } else {
    body = <Sorted requests={inbox.data.requests} today={today} />;
  }

  return (
    <>
      {branches.length > 1 && (
        <nav aria-label={t("branches")} className="flex flex-wrap gap-2">
          {branches.map((b) => (
            <Link
              key={b.id}
              href={`/quotations?branch=${b.id}`}
              aria-current={b.id === branch.id ? "page" : undefined}
              className={`${link} aria-[current=page]:bg-foreground aria-[current=page]:text-background`}
            >
              {branchName(b, locale)}
            </Link>
          ))}
        </nav>
      )}
      {body}
    </>
  );
}

type Mode = "write" | "revise" | "visit" | null;

// what staff can still do, going by the server's statuses
function actionsFor(r: InboxRequest): Exclude<Mode, null>[] {
  const q = r.quotation;
  if (q) return q.status === "issued" || q.status === "expired" ? ["revise"] : [];
  if (r.status === "open") return ["write", "visit"];
  return r.status === "inspection_booked" ? ["write"] : [];
}

// a sent Quotation waits on the Customer; anything else staff can still act on needs a reply
const groupOf = (r: InboxRequest) =>
  r.quotation?.status === "issued" ? "customer" : actionsFor(r).length > 0 ? "reply" : "done";

// the inbox shows each request's latest Quotation, so never a replaced one or a bare quoted request
const STATUSES = [
  "open",
  "inspection_booked",
  "issued",
  "expired",
  "accepted",
  "declined",
  "closed",
] as const satisfies readonly InboxStatus[];

type Notes = Record<string, string | null>;

const PAGE = 10;

// a long finished list comes ten at a time
function PagedList({
  label,
  items,
  paged,
  children,
}: {
  label: string;
  items: InboxRequest[];
  paged: boolean;
  children: (r: InboxRequest) => ReactNode;
}) {
  const t = useTranslations("quotations");
  const locale = useLocale();
  const [shown, setShown] = useState(PAGE);
  const visible = paged ? items.slice(0, shown) : items;
  const left = items.length - visible.length;
  return (
    <div className="flex flex-col gap-3">
      <ul aria-label={label} className="flex flex-col gap-3">
        {visible.map((r) => (
          <li key={r.id}>{children(r)}</li>
        ))}
      </ul>
      {left > 0 && (
        <Button variant="secondary" size="sm" className="self-start" onPress={() => setShown((n) => n + PAGE)}>
          {t("showMore", { count: formatCount(Math.min(PAGE, left), locale), left: formatCount(left, locale) })}
        </Button>
      )}
    </div>
  );
}

function Sorted({ requests, today }: { requests: InboxRequest[]; today: string }) {
  const t = useTranslations("quotations");
  // each card's last word, kept here so it survives the card moving to another group
  const [notes, setNotes] = useState<Notes>({});
  const [typed, setTyped] = useState("");
  const q = typed.trim();
  const found = q ? requests.filter((r) => matchesRequest(r, q)) : requests;

  const list = (rs: InboxRequest[], label: string, paged = false) => (
    <PagedList key={label} label={label} items={rs} paged={paged}>
      {(r) => (
        <RequestCard
          request={r}
          today={today}
          note={notes[r.id] ?? null}
          onNote={(note) => setNotes((n) => ({ ...n, [r.id]: note }))}
        />
      )}
    </PagedList>
  );
  const inGroup = (g: ReturnType<typeof groupOf>) => requests.filter((r) => groupOf(r) === g);
  const [reply, customer, done] = [inGroup("reply"), inGroup("customer"), inGroup("done")];

  return (
    <>
      <SearchField value={typed} onChange={setTyped} className="w-full sm:max-w-sm">
        <Label>{t("search")}</Label>
        <SearchField.Group>
          <SearchField.SearchIcon />
          <SearchField.Input autoComplete="off" />
          <SearchField.ClearButton />
        </SearchField.Group>
      </SearchField>
      <StatusTabs
        label={t("status")}
        allLabel={t("all")}
        statuses={STATUSES}
        labelOf={(s) => t(`states.${s}`)}
        items={found}
        statusOf={inboxStatus}
        hideEmpty
      >
        {(shown, picked) =>
          q && shown.length === 0 ? (
            <EmptyState title={t("noMatch")} body={t("noMatchBody", { q })} />
          ) : picked ? (
            list(shown, t(`states.${picked}`), true)
          ) : q ? (
            list(shown, t("found"), true)
          ) : (
            <>
              <Group title={t("needsReply")}>
                {reply.length > 0 ? (
                  list(reply, t("needsReply"))
                ) : (
                  <p className="text-sm text-muted">{t("nothingNeedsReply")}</p>
                )}
              </Group>
              {customer.length > 0 && (
                <Group title={t("waitingForCustomer")}>{list(customer, t("waitingForCustomer"))}</Group>
              )}
              {done.length > 0 && (
                <Disclosure>
                  <Disclosure.Heading>
                    <Disclosure.Trigger className="flex items-center gap-2 wg-display text-lg font-semibold">
                      {t("done")} <span className="tabular-nums text-muted">{done.length}</span>
                      <Disclosure.Indicator />
                    </Disclosure.Trigger>
                  </Disclosure.Heading>
                  <Disclosure.Content>
                    <Disclosure.Body className="pt-3">{list(done, t("done"), true)}</Disclosure.Body>
                  </Disclosure.Content>
                </Disclosure>
              )}
            </>
          )
        }
      </StatusTabs>
    </>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="wg-display text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

const TONE: Record<InboxStatus, "default" | "accent" | "success" | "warning" | "danger"> = {
  open: "accent",
  inspection_booked: "default",
  quoted: "default",
  closed: "default",
  issued: "default",
  accepted: "success",
  declined: "default",
  expired: "warning",
  replaced: "default",
};

type CardProps = { request: InboxRequest; today: string; note: string | null; onNote: (note: string | null) => void };

function RequestCard({ request, today, note: done, onNote: setDone }: CardProps) {
  const t = useTranslations("quotations");
  const tSizes = useTranslations("quotations.sizes");
  const locale = useLocale();
  const [mode, setMode] = useState<Mode>(null);
  const { customer, vehicle, quotation, booking } = request;
  const name = customer.name ?? t("noName");
  const state = inboxStatus(request);
  const vehicleText = [
    [vehicle.make, vehicle.model].filter(Boolean).join(" "),
    vehicle.plate,
    tSizes(vehicle.sizeClass),
  ]
    .filter(Boolean)
    .join(" · ");
  const label = { write: t("write"), revise: t("revise"), visit: t("bookVisit") };
  const finish = (message: string) => {
    setMode(null);
    setDone(message);
  };

  return (
    <article
      aria-labelledby={`request-${request.id}`}
      className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={`request-${request.id}`} className="wg-display text-lg font-semibold break-words">
            {name}
          </h2>
          <p className="text-sm text-muted tabular-nums">{formatPhone(customer.phone)}</p>
          <p className="text-sm text-muted">{t("asked", { date: formatMyt(request.createdAt, locale) })}</p>
        </div>
        <Chip size="sm" variant="soft" color={TONE[state]}>
          {t(`states.${state}`)}
        </Chip>
      </div>

      <div className="flex flex-wrap gap-2">
        <PhoneLinks phone={customer.phone} numberShown />
      </div>

      <div className="flex flex-col gap-1">
        <p className="font-semibold break-words">{vehicleText}</p>
        <p className="text-sm break-words">{coverageLine(request, locale)}</p>
        {quotation && (
          <p className="text-sm text-muted">
            {t("summary", {
              revision: quotation.revision,
              total: formatRm(quotation.totalSen, locale),
              date: formatMyt(quotation.expiresAt, locale, "date"),
            })}
          </p>
        )}
        {booking && (
          <Link
            href={`/bookings/${booking.id}`}
            className="self-start text-sm font-semibold underline underline-offset-4 pointer-coarse:min-h-11 pointer-coarse:content-center"
          >
            {t("openBooking", { code: booking.code })}
          </Link>
        )}
      </div>

      <Photos ids={request.photoIds} />

      {done && (
        <p role="status" className="text-sm font-semibold">
          {done}
        </p>
      )}

      {mode === "write" && (
        <QuotationForm request={request} name={name} onCancel={() => setMode(null)} onDone={finish} />
      )}
      {mode === "revise" && quotation && (
        <QuotationForm
          request={request}
          name={name}
          revising={quotation}
          onCancel={() => setMode(null)}
          onDone={finish}
        />
      )}
      {mode === "visit" && (
        <VisitForm request={request} name={name} today={today} onCancel={() => setMode(null)} onDone={finish} />
      )}

      {mode === null && actionsFor(request).length > 0 && (
        <div className="flex flex-wrap gap-2">
          {actionsFor(request).map((a, i) => (
            <Button
              key={a}
              variant={i === 0 ? "primary" : "secondary"}
              size="sm"
              onPress={() => {
                setDone(null);
                setMode(a);
              }}
            >
              {label[a]}
            </Button>
          ))}
        </div>
      )}
    </article>
  );
}

function Photos({ ids }: { ids: string[] }) {
  const t = useTranslations("quotations");
  if (ids.length === 0) return <p className="text-sm text-muted">{t("noPhotos")}</p>;
  return (
    <ul aria-label={t("photos")} className="grid grid-cols-3 gap-2 sm:grid-cols-4">
      {ids.map((id, i) => (
        <li key={id}>
          <Photo id={id} alt={t("photoAlt", { n: i + 1, count: ids.length })} />
        </li>
      ))}
    </ul>
  );
}

function Photo({ id, alt }: { id: string; alt: string }) {
  const t = useTranslations("quotations");
  const link = useQuery(photoLinkQuery(id));
  const box = "aspect-[4/3] w-full rounded-[var(--radius)] border border-border bg-background";
  if (link.isError) return <div className={`${box} p-2 text-xs text-muted`}>{t("photoFailed")}</div>;
  if (!link.data) return <div className={`${box} animate-pulse`} />;
  return (
    <a href={link.data.url} target="_blank" rel="noreferrer">
      {/* eslint-disable-next-line @next/next/no-img-element -- a presigned link that expires in minutes */}
      <img src={link.data.url} alt={alt} className={`${box} object-cover`} />
    </a>
  );
}
