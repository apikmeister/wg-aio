"use client";

import { useState } from "react";
import { Button, Input, Label, TextField, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { QueryState, ScreenProblem } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemFields, problemInfo } from "@/lib/api/browser";
import { branchName } from "@/lib/board";
import { STEPS } from "@/lib/jobs";
import { BranchPicker, JobRow, ListHeader, ListPage, jobHref, useBranchChoice } from "./parts";
import type { BranchChoice, JobListItem } from "./parts";

type Step = JobListItem["step"];
const ALL = "all";
const FILTER_STEPS: readonly Step[] = [...STEPS, "cancelled"];

export function JobsScreen({ branch, detailer = false }: { branch?: string | undefined; detailer?: boolean }) {
  const t = useTranslations("jobLists");
  const { query, choice } = useBranchChoice(branch);
  if (query.data && choice) return <BranchJobs choice={choice} detailer={detailer} />;
  return (
    <ListPage wide>
      <ListHeader title={t("jobsTitle")} />
      {query.data ? <EmptyState title={t("noBranch")} /> : <QueryState query={query} rows={3} />}
    </ListPage>
  );
}

function BranchJobs({ choice, detailer }: { choice: BranchChoice; detailer: boolean }) {
  const t = useTranslations("jobLists");
  const tStates = useTranslations("states");
  const tStep = useTranslations("dashboard.steps");
  const locale = useLocale();
  const { branch } = choice;
  const [step, setStep] = useState<Step | typeof ALL>(ALL);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  const jobs = useInfiniteQuery({
    queryKey: ["admin", "jobs", branch.id, step, from, to],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      dataOrThrow(
        api.GET("/api/admin/jobs", {
          params: {
            query: {
              branchId: branch.id,
              ...(step === ALL ? {} : { step }),
              ...(from ? { from } : {}),
              ...(to ? { to } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        }),
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
  const rows = jobs.data?.pages.flatMap((p) => p.jobs) ?? [];

  // a role that never sees Jobs gets the refusal and nothing to filter
  const refused = problemInfo(jobs.error).slug === "forbidden";
  const open = !refused && (jobs.data !== undefined || jobs.isError);
  const datesRefused = problemFields(jobs.error, ["from", "to"]).length > 0;

  return (
    <ListPage wide>
      <ListHeader
        title={t("jobsTitle")}
        lead={open ? branchName(branch, locale) : null}
        link={open ? { href: "/today", label: t("today") } : null}
      />
      {open && (
        <div className="flex flex-col gap-3">
          <BranchPicker choice={choice} path="/jobs" />
          <ToggleButtonGroup
            aria-label={t("step")}
            selectionMode="single"
            disallowEmptySelection
            size="sm"
            className="flex-wrap"
            selectedKeys={[step]}
            onSelectionChange={(keys) => {
              const [picked] = keys;
              if (picked === ALL || FILTER_STEPS.includes(picked as Step)) setStep(picked as Step);
            }}
          >
            <ToggleButton id={ALL}>{t("allSteps")}</ToggleButton>
            {FILTER_STEPS.map((s) => (
              <ToggleButton key={s} id={s}>
                {tStep(s)}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
          <div className="grid grid-cols-2 gap-3 sm:flex">
            <TextField value={from} onChange={setFrom} className="min-w-0 sm:w-44">
              <Label>{t("from")}</Label>
              <Input type="date" />
            </TextField>
            <TextField value={to} onChange={setTo} className="min-w-0 sm:w-44">
              <Label>{t("to")}</Label>
              <Input type="date" />
            </TextField>
          </div>
        </div>
      )}

      {datesRefused ? (
        <ScreenProblem error={jobs.error} messages="jobLists.dates" />
      ) : !jobs.data || refused ? (
        <QueryState query={jobs} rows={3} />
      ) : jobs.isPlaceholderData ? (
        <PageSkeleton label={tStates("loading")} rows={3} />
      ) : rows.length === 0 ? (
        <EmptyState title={t("noneMatch")} body={t("noneMatchBody")} />
      ) : (
        <>
          <ul aria-label={t("jobsTitle")} className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {rows.map((job) => (
              <JobRow key={job.id} job={job} href={jobHref(job.id, detailer)} withDate />
            ))}
          </ul>
          {jobs.hasNextPage && (
            <Button
              variant="outline"
              className="self-center"
              isPending={jobs.isFetchingNextPage}
              onPress={() => void jobs.fetchNextPage()}
            >
              {t("more")}
            </Button>
          )}
        </>
      )}
    </ListPage>
  );
}
