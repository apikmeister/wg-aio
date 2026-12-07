"use client";

import { useState } from "react";
import { Button, Input, Label, TextField, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { branchName } from "@/lib/board";
import type { AdminBranch } from "@/lib/board";
import { STEPS } from "@/lib/jobs";
import { BranchPicker, JobRow, ListHeader, ListState, TextLink, useBranchChoice } from "./parts";
import type { JobListItem } from "./parts";

type Step = JobListItem["step"];
const ALL = "all";
const FILTER_STEPS: readonly Step[] = [...STEPS, "cancelled"];

export function JobsScreen() {
  const t = useTranslations("jobLists");
  const locale = useLocale();
  const { branches, list, branch, pick } = useBranchChoice();

  return (
    <div className="flex w-full flex-col gap-4">
      <ListHeader
        title={t("jobsTitle")}
        lead={branch ? branchName(branch, locale) : null}
        link={<TextLink href="/today">{t("today")}</TextLink>}
      />
      {!branches.data ? (
        <ListState query={branches} />
      ) : !branch ? (
        <EmptyState title={t("noBranch")} />
      ) : (
        <BranchJobs branches={list} branch={branch} onPick={pick} />
      )}
    </div>
  );
}

function BranchJobs({
  branches,
  branch,
  onPick,
}: {
  branches: AdminBranch[];
  branch: AdminBranch;
  onPick: (id: string) => void;
}) {
  const t = useTranslations("jobLists");
  const tStep = useTranslations("dashboard.steps");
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
  });
  const rows = jobs.data?.pages.flatMap((p) => p.jobs) ?? [];

  return (
    <>
      <div className="flex flex-col gap-3">
        <BranchPicker branches={branches} branch={branch} onPick={onPick} />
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

      {jobs.isError && rows.length === 0 && problemInfo(jobs.error).slug === "validation" ? (
        <ProblemAlert problem={problemInfo(jobs.error)} text={t("problems.validation")} />
      ) : !jobs.data ? (
        <ListState query={jobs} />
      ) : rows.length === 0 ? (
        <EmptyState title={t("noneMatch")} body={t("noneMatchBody")} />
      ) : (
        <>
          <ul aria-label={t("jobsTitle")} className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {rows.map((job) => (
              <JobRow key={job.id} job={job} withDate />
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
    </>
  );
}
