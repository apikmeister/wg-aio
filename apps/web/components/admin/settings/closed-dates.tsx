"use client";

import { useId, useState } from "react";
import type { FormEvent } from "react";
import { Alert, Button, Disclosure } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ALL_BRANCHES } from "@/components/admin/branch-picker";
import { QueryState } from "@/components/problem-state";
import { useBranches } from "@/components/staff/queries";
import type { Branch } from "@/components/staff/queries";
import { api, dataOrThrow, problemFields } from "@/lib/api/browser";
import { mytDay } from "@/lib/board";
import { localName } from "@/lib/club";
import type { Json } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatFullDay } from "@/lib/format";
import { LOCALES } from "@/lib/prefs";
import type { components } from "@wg/contract/client";
import {
  AreaSave,
  AreaScreen,
  CellField,
  CellSelect,
  NO_WORDS,
  ScrollTable,
  td,
  textOf,
  th,
  useNamed,
  HeldWhile,
} from "./area";
import type { Change } from "./unsaved";

type Served = Json<"/api/admin/settings/closed-dates", "get">["closedDates"][number];
// the generated type drops the null a public holiday for every Branch comes with
type Row = Omit<Served, "branch"> & { branch: components["schemas"]["BranchRef"] | null };
type Reason = Row["reason"];
type Day = { date: string; branchId: string | null; reason: Reason; added: boolean };
// a day the server keeps as it is, or one of the scope's own days by its place in the list
type Line = Day & ({ fixed: true } | { fixed: false; i: number });
// each save covers one scope and goes through its own PUT
type Scope = { kind: "holidays" } | { kind: "branch"; branchId: string };

const KEY = ["admin", "settings", "closed-dates"] as const;

const dayOf = (r: Row): Day => ({ date: r.date, branchId: r.branch?.id ?? null, reason: r.reason, added: false });
const byDate = (a: Line, b: Line) => a.date.localeCompare(b.date) || (a.branchId ?? "").localeCompare(b.branchId ?? "");
const newestFirst = (a: Line, b: Line) => byDate(b, a);

// a Branch Manager reads the public holidays and edits only their own Branch's days
export function ClosedDatesSettings({ owner }: { owner: boolean }) {
  const query = useQuery({
    queryKey: KEY,
    queryFn: () => dataOrThrow(api.GET("/api/admin/settings/closed-dates")),
  });
  const branches = useBranches();
  // "today" is the Demo Clock's
  const clock = useQuery({ queryKey: ["clock"], queryFn: () => dataOrThrow(api.GET("/api/public/clock")) });
  return (
    <AreaScreen area="closedDates" back={owner}>
      {!query.data ? (
        <QueryState query={query} />
      ) : !branches.data ? (
        <QueryState query={branches} />
      ) : !clock.data ? (
        <QueryState query={clock} />
      ) : (
        <Scopes
          rows={query.data.closedDates as Row[]}
          branches={branches.data.branches}
          owner={owner}
          today={mytDay(clock.data.now)}
        />
      )}
    </AreaScreen>
  );
}

function Scopes({ rows, branches, owner, today }: { rows: Row[]; branches: Branch[]; owner: boolean; today: string }) {
  const t = useTranslations("settings.closedDates");
  const named = useNamed();
  const holidays = rows.filter((r) => r.kind === "public_holiday");
  return (
    <div className="flex flex-col gap-5">
      {owner ? (
        <ScopeForm
          scope={{ kind: "holidays" }}
          title={t("holidays")}
          lead={t("holidaysLead")}
          saveLabel={t("saveHolidays")}
          rows={holidays}
          branches={branches}
          today={today}
        />
      ) : (
        <section className="flex min-w-0 flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-5">
          <h2 className="wg-display text-lg font-bold">{t("holidays")}</h2>
          <p className="text-sm text-muted">{t("holidaysReadOnly")}</p>
          <DayList
            label={t("holidays")}
            lines={holidays.map((r): Line => ({ ...dayOf(r), fixed: true }))}
            today={today}
            branches={branches}
            withBranch
          />
        </section>
      )}
      {branches.map((b) => (
        <ScopeForm
          key={b.id}
          scope={{ kind: "branch", branchId: b.id }}
          title={t("branchDates", { branch: named(b) })}
          saveLabel={t("saveBranch", { branch: named(b) })}
          rows={rows.filter((r) => r.kind === "branch" && r.branch?.id === b.id)}
          branches={branches}
          today={today}
        />
      ))}
    </div>
  );
}

// one scope's days: the public holidays, or one Branch's own; each saves on its own
function ScopeForm({
  scope,
  title,
  lead,
  saveLabel,
  rows,
  branches,
  today,
}: {
  scope: Scope;
  title: string;
  lead?: string;
  saveLabel: string;
  rows: Row[];
  branches: Branch[];
  today: string;
}) {
  const t = useTranslations("settings");
  const locale = useLocale();
  const named = useNamed();
  const queryClient = useQueryClient();
  const headingId = useId();
  const list = scope.kind === "holidays" ? "holidays" : "dates";
  const [days, setDays] = useState(() => rows.filter((r) => r.editable).map(dayOf));
  // what the server holds, kept here so a save counts as saved before the list reloads
  const [saved, setSaved] = useState(days);

  const save = useMutation({
    mutationFn: async (sent: Day[]) => {
      if (scope.kind === "holidays") {
        const body = { holidays: sent.map(({ date, branchId, reason }) => ({ date, branchId, reason })) };
        await dataOrThrow(api.PUT("/api/admin/settings/closed-dates/holidays", { body }));
      } else {
        const body = { dates: sent.map(({ date, reason }) => ({ date, reason })) };
        const params = { path: { branchId: scope.branchId } };
        await dataOrThrow(api.PUT("/api/admin/settings/closed-dates/branches/{branchId}", { params, body }));
      }
      return sent;
    },
    onSuccess: (sent) => {
      setDays(sent.map((d) => ({ ...d, added: false })));
      setSaved(sent.map((d) => ({ ...d, added: false })));
      void queryClient.invalidateQueries({ queryKey: KEY });
    },
  });
  const fields = ["date", "branchId", ...LOCALES.map((l) => `reason.${l}`)];
  const invalid = problemFields(
    save.error,
    days.flatMap((_, i) => fields.map((f) => `${list}.${i}.${f}`)),
  );

  const lines: Line[] = [
    ...rows.filter((r) => !r.editable).map((r): Line => ({ ...dayOf(r), fixed: true })),
    ...days.map((d, i): Line => ({ ...d, fixed: false, i })),
  ];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(days);
  };
  const keyOf = (d: Day) => `${d.date}:${d.branchId ?? ""}`;
  const branchLabel = (id: string | null) => {
    const b = id && branches.find((x) => x.id === id);
    return b ? named(b) : t("closedDates.everyBranch");
  };
  const showDay = (d: Day) =>
    [scope.kind === "holidays" ? branchLabel(d.branchId) : null, localName(d.reason, locale)]
      .filter(Boolean)
      .join(" · ");
  const changes: Change[] = [
    ...saved
      .filter((d) => !days.some((n) => keyOf(n) === keyOf(d)))
      .map((d) => ({
        key: `-${keyOf(d)}`,
        label: formatFullDay(d.date, locale),
        from: showDay(d),
        to: t("closedDates.removed"),
      })),
    ...days
      .filter((d) => !saved.some((o) => keyOf(o) === keyOf(d)))
      .map((d) => ({
        key: `+${keyOf(d)}`,
        label: formatFullDay(d.date, locale),
        from: t("closedDates.notClosed"),
        to: showDay(d),
      })),
  ];

  return (
    <form
      aria-labelledby={headingId}
      onSubmit={submit}
      noValidate
      className="flex min-w-0 flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-5"
    >
      <h2 id={headingId} className="wg-display text-lg font-bold">
        {title}
      </h2>
      {lead && <p className="text-sm text-muted">{lead}</p>}
      <HeldWhile saving={save.isPending}>
        <DayList
          label={title}
          lines={lines}
          today={today}
          branches={branches}
          withBranch={scope.kind === "holidays"}
          invalid={(i) => invalid.some((path) => path.startsWith(`${list}.${i}.`))}
          onRemove={(i) => setDays((all) => all.filter((_, j) => j !== i))}
        />
        <NewDay
          branches={scope.kind === "holidays" ? branches.map((b) => ({ value: b.id, label: named(b) })) : null}
          onAdd={(day) =>
            setDays((all) => [...all, { ...day, branchId: scope.kind === "holidays" ? day.branchId : scope.branchId }])
          }
        />
      </HeldWhile>
      {days.some((d) => d.added) && (
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{t("closedDates.warning")}</Alert.Title>
          </Alert.Content>
        </Alert>
      )}
      <AreaSave area="closedDates" saving={save} label={saveLabel} changes={changes} />
    </form>
  );
}

// the days to come, soonest first; the days gone by folded away under them, newest first
function DayList({
  label,
  lines,
  today,
  ...table
}: {
  label: string;
  lines: Line[];
  today: string;
  branches: Branch[];
  withBranch: boolean;
  invalid?: (i: number) => boolean;
  onRemove?: (i: number) => void;
}) {
  const t = useTranslations("settings.closedDates");
  // a day still being changed stays in view, even one that's gone by, so the server's answer shows
  const gone = (line: Line) => line.fixed && line.date < today;
  const ahead = lines.filter((line) => !gone(line)).sort(byDate);
  const past = lines.filter(gone).sort(newestFirst);
  return (
    <>
      <DayTable label={label} lines={ahead} empty={t(past.length ? "noneAhead" : "empty")} {...table} />
      {past.length > 0 && (
        <Disclosure>
          <Disclosure.Heading level={3}>
            <Disclosure.Trigger className="flex items-center gap-2 py-1 text-sm font-semibold">
              {t("pastDays", { count: past.length })}
              <Disclosure.Indicator />
            </Disclosure.Trigger>
          </Disclosure.Heading>
          <Disclosure.Content>
            <Disclosure.Body className="p-0 pt-1 text-muted">
              <DayTable
                label={t("pastOf", { title: label })}
                lines={past}
                empty=""
                branches={table.branches}
                withBranch={table.withBranch}
              />
            </Disclosure.Body>
          </Disclosure.Content>
        </Disclosure>
      )}
    </>
  );
}

function DayTable({
  label,
  lines,
  empty,
  branches,
  withBranch,
  invalid = () => false,
  onRemove,
}: {
  label: string;
  lines: Line[];
  empty: string;
  branches: Branch[];
  withBranch: boolean;
  invalid?: (i: number) => boolean;
  onRemove?: (i: number) => void;
}) {
  const t = useTranslations("settings.closedDates");
  const locale = useLocale();
  const named = useNamed();
  if (lines.length === 0) return <p className="text-sm text-muted">{empty}</p>;
  const where = (branchId: string | null) => {
    const b = branchId && branches.find((x) => x.id === branchId);
    return b ? named(b) : t("everyBranch");
  };
  return (
    <ScrollTable stack label={label}>
      <thead>
        <tr>
          <th scope="col" className={th}>
            {t("date")}
          </th>
          {withBranch && (
            <th scope="col" className={th}>
              {t("closes")}
            </th>
          )}
          <th scope="col" className={th}>
            {t("reason")}
          </th>
          {onRemove && (
            <th scope="col" className={th}>
              <span className="sr-only">{t("fixed")}</span>
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {lines.map((line) => {
          const date = formatMyt(`${line.date}T12:00:00+08:00`, locale, "date");
          const bad = !line.fixed && invalid(line.i);
          return (
            <tr
              key={`${line.fixed ? "fixed" : line.i}:${line.branchId ?? ALL_BRANCHES}:${line.date}`}
              aria-invalid={bad || undefined}
              className={`grid-cols-[1fr_auto] items-center max-sm:gap-y-0 max-sm:py-1.5 ${bad ? "bg-danger-soft" : ""}`}
            >
              <td className={`${td} font-medium whitespace-nowrap sm:font-normal`}>
                <time dateTime={line.date}>{date}</time>
              </td>
              {withBranch && <td className={`${td} max-sm:hidden`}>{where(line.branchId)}</td>}
              <td className={`${td} col-start-1`}>
                {localName(line.reason, locale)}
                {withBranch && line.branchId && <span className="text-muted sm:hidden"> · {where(line.branchId)}</span>}
              </td>
              {onRemove && (
                <td className={`${td} col-start-2 row-span-2 row-start-1`}>
                  {line.fixed ? (
                    <span className="text-muted">{t("fixed")}</span>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t("remove", { date })}
                      onPress={() => onRemove(line.i)}
                    >
                      {t("removeShort")}
                    </Button>
                  )}
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </ScrollTable>
  );
}

// the day to close and why, in each language the Owner has words for
function NewDay({
  branches,
  onAdd,
}: {
  branches: { value: string; label: string }[] | null;
  onAdd: (day: Day) => void;
}) {
  const t = useTranslations("settings");
  const tLanguage = useTranslations("language");
  const [date, setDate] = useState("");
  const [where, setWhere] = useState(ALL_BRANCHES);
  const [reason, setReason] = useState(NO_WORDS);
  const ready = date !== "" && reason.en.trim() !== "";
  const add = () => {
    onAdd({
      date,
      branchId: where === ALL_BRANCHES ? null : where,
      reason: textOf(reason),
      added: true,
    });
    setDate("");
    setReason(NO_WORDS);
  };
  return (
    <Disclosure>
      <Disclosure.Heading level={3}>
        <Disclosure.Trigger className="flex items-center gap-2 py-1 text-sm font-semibold">
          {t("closedDates.newDay")}
          <Disclosure.Indicator />
        </Disclosure.Trigger>
      </Disclosure.Heading>
      <Disclosure.Content>
        <Disclosure.Body className="flex min-w-0 flex-col gap-3 p-0 pt-1">
          <div className="grid gap-3 sm:grid-cols-2">
            <CellField label={t("closedDates.day")} value={date} onChange={setDate} type="date" showLabel />
            {branches && (
              <CellSelect
                label={t("closedDates.closes")}
                value={where}
                options={[{ value: ALL_BRANCHES, label: t("closedDates.everyBranch") }, ...branches]}
                onChange={setWhere}
                showLabel
              />
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {LOCALES.map((l) => {
              const label = t("closedDates.reasonIn", { language: tLanguage(l) });
              return (
                <CellField
                  key={l}
                  label={l === "en" ? label : t("optional", { label })}
                  value={reason[l]}
                  onChange={(text) => setReason((r) => ({ ...r, [l]: text }))}
                  showLabel
                  className="min-w-0"
                />
              );
            })}
          </div>
          <Button variant="secondary" size="sm" className="self-start" isDisabled={!ready} onPress={add}>
            {t("closedDates.add")}
          </Button>
        </Disclosure.Body>
      </Disclosure.Content>
    </Disclosure>
  );
}
