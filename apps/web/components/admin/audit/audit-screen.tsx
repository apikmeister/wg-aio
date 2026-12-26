"use client";

import { Fragment, useId, useState } from "react";
import { Button, Checkbox, CloseButton, Input, Label, ListBox, Select, TextField } from "@heroui/react";
import type { AuditAction } from "@wg/contract/client";
import { useLocale, useTranslations } from "next-intl";
import { LoadOlder, useCursorPages } from "@/components/load-older";
import { QueryState } from "@/components/problem-state";
import { CardsSkeleton, EmptyState } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { branchName } from "@/lib/board";
import type { Json } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";

type Entry = Json<"/api/admin/audit", "get">["entries"][number];
type Named = NonNullable<Entry["actor"]>;

// a row per entry, as tall as a closed one
function EntriesSkeleton() {
  const tStates = useTranslations("states");
  return <CardsSkeleton label={tStates("loading")} heights={["h-24", "h-24", "h-24", "h-24", "h-24"]} />;
}

export function AuditScreen() {
  const t = useTranslations("audit");
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      <AuditLog />
    </>
  );
}

function AuditLog() {
  const t = useTranslations("audit");
  const [day, setDay] = useState("");
  const [action, setAction] = useState<AuditAction | typeof ALL>(ALL);
  const [person, setPerson] = useState<Named | null>(null);
  const [customer, setCustomer] = useState<Named | null>(null);
  // a sign-in every few minutes drowns the rest, so they wait until asked for
  const [signIns, setSignIns] = useState(false);

  const query = {
    ...(day ? { from: day, to: day } : {}),
    ...(action === ALL ? {} : { action }),
    ...(person ? { actorId: person.id } : {}),
    ...(customer ? { customerId: customer.id } : {}),
  };
  const { query: log, items: entries } = useCursorPages(
    ["admin", "audit", query],
    (cursor) =>
      dataOrThrow(api.GET("/api/admin/audit", { params: { query: { ...query, ...(cursor ? { cursor } : {}) } } })),
    (page) => page.entries,
    { keepPrevious: true },
  );
  // a role without the log gets the refusal and nothing to filter
  const refused = problemInfo(log.error).slug === "forbidden";
  const hiding = action === ALL && !signIns;
  const shown = hiding ? entries.filter((e) => e.action !== SIGN_IN) : entries;
  const hidden = entries.length - shown.length;

  return (
    <>
      <div role="group" aria-label={t("filters")} hidden={refused} className="flex flex-col gap-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
          <div className="flex items-end gap-2">
            <TextField value={day} onChange={setDay} className="min-w-0 flex-1 sm:w-44 sm:flex-none">
              <Label>{t("day")}</Label>
              <Input type="date" />
            </TextField>
            <Button variant="secondary" size="sm" className="mb-0.5" isDisabled={!day} onPress={() => setDay("")}>
              {t("everyDay")}
            </Button>
          </div>
          <ActionPicker value={action} onChange={setAction} />
          {action === ALL && (
            <Checkbox isSelected={signIns} onChange={setSignIns} className="sm:mb-2">
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <Label>{t("showSignIns")}</Label>
              </Checkbox.Content>
            </Checkbox>
          )}
        </div>
        {(person || customer) && (
          <div className="flex flex-wrap gap-2">
            {person && (
              <FilterChip
                label={t("personFilter", { name: person.name ?? "" })}
                clear={t("clearPerson")}
                onClear={() => setPerson(null)}
              />
            )}
            {customer && (
              <FilterChip
                label={t("customerFilter", { name: customer.name ?? "" })}
                clear={t("clearCustomer")}
                onClear={() => setCustomer(null)}
              />
            )}
          </div>
        )}
      </div>
      {!log.data || refused ? (
        <QueryState query={log} skeleton={<EntriesSkeleton />} />
      ) : log.isPlaceholderData ? (
        <EntriesSkeleton />
      ) : shown.length === 0 && hidden === 0 ? (
        <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />
      ) : (
        <>
          {hiding && hidden > 0 && <p className="text-sm text-muted">{t("signInsHidden", { count: hidden })}</p>}
          <ul aria-label={t("entries")} className="flex flex-col gap-2">
            {shown.map((e) => (
              <EntryRow key={e.id} entry={e} onPerson={setPerson} onCustomer={setCustomer} />
            ))}
          </ul>
          <LoadOlder query={log} label={t("older")} />
        </>
      )}
    </>
  );
}

const ALL = "all";
const SIGN_IN = "auth.sign_in";
// the actions worth picking out; anything else still shows in the list
const ACTIONS = [
  "points.earn",
  "points.spend",
  "points.adjust",
  "points.adjustment_request",
  "points.adjustment_reject",
  "points.expire",
  "booking.create",
  "booking.move",
  "booking.auto_move",
  "booking.no_show",
  "booking.cancel",
  "job.checkin",
  "job.checkin_edit",
  "job.checkin_undo",
  "job.assign",
  "job.extend",
  "job.problem",
  "job.problem_handled",
  "job.qc",
  "job.collect",
  "payment.create",
  "payment.void",
  "refund.raise",
  "refund.approve",
  "refund.reject",
  "customer.view",
  "customer.merge",
  "auth.sign_in",
  "auth.sign_in_failed",
  "auth.locked",
  "auth.sessions_revoked",
  "staff.role_changed",
  "demo.reset",
  "settings.prices",
  "settings.club",
  "demo.clock_move",
] as const satisfies readonly AuditAction[];

function ActionPicker({
  value,
  onChange,
}: {
  value: AuditAction | typeof ALL;
  onChange: (action: AuditAction | typeof ALL) => void;
}) {
  const t = useTranslations("audit");
  const actionLabel = useActionLabel();
  const option = (id: string, label: string) => (
    <ListBox.Item key={id} id={id} textValue={label}>
      {label}
      <ListBox.ItemIndicator />
    </ListBox.Item>
  );
  return (
    <Select
      className="w-full sm:w-64"
      value={value}
      onChange={(key) => {
        const picked = ACTIONS.find((a) => a === key);
        if (picked || key === ALL) onChange(picked ?? ALL);
      }}
    >
      <Label>{t("action")}</Label>
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {option(ALL, t("allActions"))}
          {ACTIONS.map((a) => option(a, actionLabel(a)))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}

function FilterChip({ label, clear, onClear }: { label: string; clear: string; onClear: () => void }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-surface py-0.5 pr-1 pl-3 text-sm">
      <span className="truncate">{label}</span>
      <CloseButton aria-label={clear} onPress={onClear} />
    </span>
  );
}

function EntryRow({
  entry,
  onPerson,
  onCustomer,
}: {
  entry: Entry;
  onPerson: (person: Named) => void;
  onCustomer: (customer: Named) => void;
}) {
  const t = useTranslations("audit");
  const locale = useLocale();
  const actionLabel = useActionLabel();
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const nameButton = "text-left break-words underline decoration-border underline-offset-4 hover:decoration-foreground";
  return (
    <li className="flex flex-col gap-2 rounded-[var(--radius)] border border-border bg-surface px-3 py-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-semibold break-words">{actionLabel(entry.action)}</span>
          {/* a name narrows the log to that person or Customer */}
          <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-sm">
            {entry.actor ? (
              <button
                type="button"
                className={nameButton}
                aria-label={t("onlyPerson", { name: entry.actor.name ?? t("someone") })}
                onClick={() => onPerson(entry.actor!)}
              >
                {entry.actor.name ?? t("someone")}
              </button>
            ) : (
              <span>{t("system")}</span>
            )}
            {entry.customer && (
              <button
                type="button"
                className={`${nameButton} text-muted`}
                aria-label={t("onlyCustomer", { name: entry.customer.name ?? t("someone") })}
                onClick={() => onCustomer(entry.customer!)}
              >
                {entry.customer.name ?? t("someone")}
              </button>
            )}
            {entry.branch && <span className="text-muted">{branchName(entry.branch, locale)}</span>}
          </span>
          <span className="text-xs text-muted tabular-nums">
            {t("demoAt", { time: formatMyt(entry.demoAt, locale) })} ·{" "}
            {t("realAt", { time: formatMyt(entry.realAt, locale) })}
          </span>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0"
          aria-expanded={open}
          aria-controls={detailsId}
          onPress={() => setOpen(!open)}
        >
          {t(open ? "hideDetails" : "showDetails")}
        </Button>
      </div>
      {open && (
        <div id={detailsId} className="flex flex-col gap-3 border-t border-separator pt-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Snapshot label={t("before")} values={entry.before} />
            <Snapshot label={t("after")} values={entry.after} />
          </div>
          {entry.reason && <p className="text-sm break-words">{t("reason", { reason: entry.reason })}</p>}
          {entry.approver && (
            <p className="text-sm">{t("approvedBy", { name: entry.approver.name ?? t("someone") })}</p>
          )}
        </div>
      )}
    </li>
  );
}

// what the server recorded, key by key; nested values stay as JSON
function Snapshot({ label, values }: { label: string; values: Entry["before"] }) {
  const t = useTranslations("audit");
  const pairs = Object.entries(values ?? {});
  return (
    <section aria-label={label} className="flex min-w-0 flex-col gap-1.5">
      <h3 className="text-xs font-semibold text-muted">{label}</h3>
      {pairs.length === 0 ? (
        <p className="text-sm text-muted">{t("nothingRecorded")}</p>
      ) : (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
          {pairs.map(([key, value]) => (
            <Fragment key={key}>
              <dt className="font-mono text-xs leading-5 text-muted">{key}</dt>
              <dd className="font-mono text-xs leading-5 break-all">
                {typeof value === "string" ? value : JSON.stringify(value)}
              </dd>
            </Fragment>
          ))}
        </dl>
      )}
    </section>
  );
}

// an entry from an older version can have an action with no words now
function useActionLabel() {
  const t = useTranslations("audit.actions");
  return (action: string) => (t.has(action as "job.qc") ? t(action as "job.qc") : action);
}
