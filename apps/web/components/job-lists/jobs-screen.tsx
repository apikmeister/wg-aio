"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import {
  Button,
  FieldError,
  Input,
  Label,
  SearchField,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
} from "@heroui/react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { SEARCH_MAX, SEARCH_MIN } from "@wg/contract/client";
import { LoadOlder, useCursorPages } from "@/components/load-older";
import { QueryState, ScreenProblem } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemFields, problemInfo } from "@/lib/api/browser";
import { branchName } from "@/lib/board";
import { FILTER_STEPS, jobsHref, rememberJobsList } from "@/lib/job-filter";
import type { JobFilter } from "@/lib/job-filter";
import { BranchPicker, JobRow, ListHeader, ListPage, jobHref, useBranchChoice } from "./parts";
import type { BranchChoice, JobListItem } from "./parts";

type Step = JobListItem["step"];
type Narrowing = Omit<JobFilter, "branch">;
const ALL = "all";

export function JobsScreen({ filter = {}, detailer = false }: { filter?: JobFilter; detailer?: boolean }) {
  const t = useTranslations("jobLists");
  const { query, choice } = useBranchChoice(filter.branch);
  // the server refuses a Detailer's search
  const asked = detailer ? { ...filter, q: undefined } : filter;
  if (query.data && choice) return <BranchJobs choice={choice} asked={asked} detailer={detailer} />;
  return (
    <ListPage wide>
      <ListHeader title={t("jobsTitle")} />
      {query.data ? <EmptyState title={t("noBranch")} /> : <QueryState query={query} rows={3} />}
    </ListPage>
  );
}

const narrowingOf = ({ step, problem, from, to, q }: JobFilter): Narrowing => ({ step, problem, from, to, q });

// the address holds the filter; this keeps the screen quick and follows the address when it changes elsewhere
function useAddressFilter(branchId: string, asked: JobFilter) {
  const router = useRouter();
  const askedHref = jobsHref(asked);
  const [seen, setSeen] = useState(askedHref);
  const [narrowing, setNarrowing] = useState(() => narrowingOf(asked));
  if (askedHref !== seen) {
    setSeen(askedHref);
    setNarrowing(narrowingOf(asked));
  }
  const filter: JobFilter = { ...narrowing, branch: branchId };

  useEffect(() => rememberJobsList({ ...narrowing, branch: branchId }), [branchId, narrowing]);

  const change = (next: JobFilter) => {
    setNarrowing(narrowingOf(next));
    router.replace(jobsHref({ ...next, branch: branchId }), { scroll: false });
  };
  return { filter, change };
}

function BranchJobs({ choice, asked, detailer }: { choice: BranchChoice; asked: JobFilter; detailer: boolean }) {
  const t = useTranslations("jobLists");
  const tStates = useTranslations("states");
  const tStep = useTranslations("dashboard.steps");
  const locale = useLocale();
  const { branch } = choice;
  const { filter, change } = useAddressFilter(branch.id, asked);
  const step = filter.step ?? ALL;
  const from = filter.from ?? "";
  const to = filter.to ?? "";
  const q = filter.q ?? "";

  const { query: jobs, items: rows } = useCursorPages(
    ["admin", "jobs", branch.id, step, filter.problem ?? "", from, to, q],
    (cursor) =>
      dataOrThrow(
        api.GET("/api/admin/jobs", {
          params: {
            query: {
              branchId: branch.id,
              ...(step === ALL ? {} : { step }),
              ...(filter.problem ? { problem: filter.problem } : {}),
              ...(from ? { from } : {}),
              ...(to ? { to } : {}),
              ...(q ? { q } : {}),
              ...(cursor ? { cursor } : {}),
            },
          },
        }),
      ),
    (page) => page.jobs,
    { keepPrevious: true },
  );

  // a role that never sees Jobs gets the refusal and nothing to filter
  const refused = problemInfo(jobs.error).slug === "forbidden";
  const open = !refused && (jobs.data !== undefined || jobs.isError);
  const datesRefused = problemFields(jobs.error, ["from", "to"]).length > 0;
  // open if the page came with dates; after that it stays as the person left it
  const [datesAtFirst] = useState(Boolean(from || to));

  return (
    <ListPage wide>
      <ListHeader
        title={t("jobsTitle")}
        lead={open ? branchName(branch, locale) : null}
        link={open ? { href: "/today", label: t("today") } : null}
      />
      {open && (
        <div className="flex flex-col gap-3">
          <BranchPicker choice={choice} href={(id) => jobsHref({ ...filter, branch: id })} />
          {!detailer && <JobSearch key={q} q={q} onSearch={(next) => change({ ...filter, q: next })} />}
          <ToggleButtonGroup
            isDetached
            aria-label={t("step")}
            selectionMode="single"
            disallowEmptySelection
            size="sm"
            className="flex-wrap justify-start gap-2"
            selectedKeys={[step]}
            onSelectionChange={(keys) => {
              const [picked] = keys;
              if (picked === ALL) change({ ...filter, step: undefined });
              else if (FILTER_STEPS.includes(picked as Step)) change({ ...filter, step: picked as Step });
            }}
          >
            <ToggleButton id={ALL}>{t("allSteps")}</ToggleButton>
            {FILTER_STEPS.map((s) => (
              <ToggleButton key={s} id={s}>
                {tStep(s)}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <ToggleButton
            size="sm"
            className="self-start"
            isSelected={filter.problem === "open"}
            onChange={(on) => change({ ...filter, problem: on ? "open" : undefined })}
          >
            {t("openProblems")}
          </ToggleButton>
          {/* dates are the rarer filter, so they fold away until used */}
          <details open={datesAtFirst || undefined} className="group">
            <summary className="flex w-max cursor-pointer list-none items-center gap-1.5 text-sm font-medium pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
              {t("moreFilters")}
              <svg
                aria-hidden
                viewBox="0 0 12 12"
                className="size-3 transition-transform group-open:rotate-180"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <path d="M3 4.5 6 7.5 9 4.5" />
              </svg>
            </summary>
            <div className="grid grid-cols-2 gap-3 pt-2 sm:flex">
              <TextField
                value={from}
                onChange={(v) => change({ ...filter, from: v || undefined })}
                className="min-w-0 sm:w-44"
              >
                <Label>{t("from")}</Label>
                <Input type="date" />
              </TextField>
              <TextField
                value={to}
                onChange={(v) => change({ ...filter, to: v || undefined })}
                className="min-w-0 sm:w-44"
              >
                <Label>{t("to")}</Label>
                <Input type="date" />
              </TextField>
            </div>
          </details>
        </div>
      )}

      {datesRefused ? (
        <ScreenProblem error={jobs.error} messages="jobLists.dates" />
      ) : !jobs.data || refused ? (
        <QueryState query={jobs} rows={3} />
      ) : jobs.isPlaceholderData ? (
        <PageSkeleton label={tStates("loading")} rows={3} />
      ) : rows.length === 0 ? (
        <EmptyState title={t("noneMatch")} body={q ? t("noneMatchSearch", { q }) : t("noneMatchBody")} />
      ) : (
        <>
          <ul aria-label={t("jobsTitle")} className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {rows.map((job) => (
              <JobRow key={job.id} job={job} href={jobHref(job.id, detailer)} />
            ))}
          </ul>
          <LoadOlder query={jobs} label={t("more")} />
        </>
      )}
    </ListPage>
  );
}

function JobSearch({ q, onSearch }: { q: string; onSearch: (q: string | undefined) => void }) {
  const t = useTranslations("jobLists");
  const [typed, setTyped] = useState(q);
  const [tooShort, setTooShort] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = typed.trim();
    if (next.length > 0 && next.length < SEARCH_MIN) setTooShort(true);
    else onSearch(next || undefined);
  };
  return (
    <form role="search" onSubmit={submit} className="flex items-start gap-2">
      <SearchField
        value={typed}
        onChange={(v) => {
          setTyped(v);
          setTooShort(false);
        }}
        onClear={() => onSearch(undefined)}
        isInvalid={tooShort}
        className="min-w-0 flex-1 sm:max-w-sm"
      >
        <Label>{t("search")}</Label>
        <SearchField.Group>
          <SearchField.SearchIcon />
          <SearchField.Input autoComplete="off" maxLength={SEARCH_MAX} />
          <SearchField.ClearButton />
        </SearchField.Group>
        <FieldError>{t("searchTooShort", { min: SEARCH_MIN })}</FieldError>
      </SearchField>
      <Button type="submit" variant="secondary" className="mt-6">
        {t("searchButton")}
      </Button>
    </form>
  );
}
