"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, Description, Label, Radio, RadioGroup, TextArea, TextField } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Panel } from "@/components/jobs/panel";
import { PhotoGrid } from "@/components/jobs/photo-grid";
import { PhotoUpload } from "@/components/jobs/photo-upload";
import { ScreenProblem } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import { formatMyt } from "@/lib/demo-time";
import type { StaffJob } from "@/lib/jobs";
import { useDuration } from "@/lib/labels";

const STEP_MIN = 30;
const MESSAGES = "jobDetail";

// a change to the Job, after which the screen reads it again
function useJobChange<V, R>(job: StaffJob, call: (vars: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: call,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin", "job", job.id] }),
  });
}

// what can happen next, by step; only what this actor may do is offered, and the server checks again
export function JobActions({ job }: { job: StaffJob }) {
  const t = useTranslations("jobDetail");
  const latest = job.agreedWork[0];
  switch (job.step) {
    case "checked_in":
      if (latest?.awaitingCustomer) {
        return (
          <Panel title={t("awaitingApproval", { name: job.customer.name, version: latest.version })} tone="warning" />
        );
      }
      if (latest?.status === "agreed" && job.can.assign) return <AssignDetailer job={job} />;
      return <Panel title={t("atCheckIn")} body={t("atCheckInBody")} />;
    case "in_progress":
      return (
        <>
          <SentBack job={job} />
          {job.can.assign && <AssignDetailer job={job} />}
          {job.can.extend && <ExtendForm job={job} />}
        </>
      );
    case "qc":
      return job.can.qc ? <QualityCheck job={job} /> : <Panel title={t("waitingForQc")} />;
    case "ready":
      return <ReadyToCollect job={job} />;
    case "collected":
      return <Panel title={t("collectedDone")} tone="good" />;
    default:
      return <Panel title={t("cancelled")} />;
  }
}

// the latest QC sent it back: the note stays up until it passes
function SentBack({ job }: { job: StaffJob }) {
  const t = useTranslations("jobDetail");
  const last = job.timeline.findLast((e) => e.kind === "qc_send_back" || e.kind === "qc_pass");
  if (last?.kind !== "qc_send_back") return null;
  return (
    <Panel title={t("sentBack", { name: job.detailer?.name ?? "" })} tone="danger">
      {last.note && <p className="break-words">{last.note}</p>}
    </Panel>
  );
}

function AssignDetailer({ job }: { job: StaffJob }) {
  const t = useTranslations("jobDetail");
  const [picked, setPicked] = useState<string | null>(null);
  const assign = useJobChange(job, (detailerLoginId: string) =>
    dataOrThrow(
      api.POST("/api/admin/jobs/{id}/assign", { params: { path: { id: job.id } }, body: { detailerLoginId } }),
    ),
  );
  const done = assign.isSuccess ? job.detailers.find((d) => d.id === assign.variables)?.name : undefined;
  return (
    <Panel title={t("detailer")}>
      {job.detailers.length === 0 ? (
        <p className="text-sm text-muted">{t("noDetailers")}</p>
      ) : (
        <RadioGroup
          aria-label={t("detailer")}
          value={picked ?? job.detailer?.id ?? null}
          onChange={setPicked}
          className="flex flex-wrap gap-x-5 gap-y-2"
        >
          {job.detailers.map((d) => (
            <Radio key={d.id} value={d.id}>
              <Radio.Content>
                <Radio.Control>
                  <Radio.Indicator />
                </Radio.Control>
                <Label>{d.name}</Label>
              </Radio.Content>
            </Radio>
          ))}
        </RadioGroup>
      )}
      {done && <p className="text-sm font-medium">{t("assigned", { name: done })}</p>}
      <ScreenProblem messages={MESSAGES} error={assign.error} />
      <Button
        variant="primary"
        className="self-start"
        isDisabled={!picked || picked === job.detailer?.id}
        isPending={assign.isPending}
        onPress={() => picked && assign.mutate(picked)}
      >
        {t("assign")}
      </Button>
    </Panel>
  );
}

function ExtendForm({ job }: { job: StaffJob }) {
  const t = useTranslations("jobDetail");
  const tBoard = useTranslations("board.actions");
  const locale = useLocale();
  const duration = useDuration();
  const [steps, setSteps] = useState(1);
  const extend = useJobChange(job, (by: number) =>
    dataOrThrow(api.POST("/api/admin/jobs/{id}/extend", { params: { path: { id: job.id } }, body: { steps: by } })),
  );
  const by = duration(steps * STEP_MIN);
  const result = extend.data;
  return (
    <form
      aria-label={tBoard("extend")}
      className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-5"
      onSubmit={(e) => {
        e.preventDefault();
        extend.mutate(steps);
      }}
    >
      <h2 className="wg-display text-lg font-bold">{tBoard("extend")}</h2>
      <p className="text-sm text-muted">{tBoard("extendHint")}</p>
      <div className="flex items-center gap-2">
        <Button
          isIconOnly
          size="sm"
          variant="secondary"
          aria-label={tBoard("lessTime")}
          isDisabled={steps <= 1}
          onPress={() => setSteps(steps - 1)}
        >
          −
        </Button>
        <output aria-live="polite" className="wg-display min-w-20 text-center font-semibold tabular-nums">
          +{by}
        </output>
        <Button
          isIconOnly
          size="sm"
          variant="secondary"
          aria-label={tBoard("moreTime")}
          onPress={() => setSteps(steps + 1)}
        >
          +
        </Button>
      </div>
      {result && (
        <div role="status" className="flex flex-col gap-1 text-sm font-medium">
          <p>{t("extendedTo", { time: formatMyt(result.end, locale, "time") })}</p>
          {result.moved.map((m) => (
            <p key={m.bookingId}>{t("bookingMoved", { bay: m.bayCode })}</p>
          ))}
          {result.clash && <p>{t("bookingClash")}</p>}
        </div>
      )}
      <ScreenProblem messages={MESSAGES} error={extend.error} />
      <Button type="submit" variant="primary" size="sm" className="self-start" isPending={extend.isPending}>
        {tBoard("extendBy", { duration: by })}
      </Button>
    </form>
  );
}

function QualityCheck({ job }: { job: StaffJob }) {
  const t = useTranslations("jobDetail");
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");
  const after = job.photos.filter((p) => p.purpose === "job_after");
  const qc = useJobChange(job, (body: { result: "pass" } | { result: "send_back"; note: string }) =>
    dataOrThrow(api.POST("/api/admin/jobs/{id}/qc", { params: { path: { id: job.id } }, body })),
  );
  return (
    <Panel title={t("qcTitle")} body={t("qcBody")}>
      {after.length > 0 ? (
        <PhotoGrid photos={after} alt={(n) => t("photoAlt", { n })} />
      ) : (
        <p className="text-sm font-medium">{t("needAfterPhoto")}</p>
      )}
      <PhotoUpload
        jobId={job.id}
        purpose="job_after"
        texts={{
          add: t("addAfterPhotos"),
          uploading: (progress) => t("uploading", progress),
          wrongType: t("wrongType"),
          failed: t("uploadFailed"),
        }}
        onSettled={() => queryClient.invalidateQueries({ queryKey: ["admin", "job", job.id] })}
      />
      <ScreenProblem messages={MESSAGES} error={qc.error} />
      <Button
        variant="primary"
        className="self-start"
        isPending={qc.isPending && qc.variables?.result === "pass"}
        isDisabled={qc.isPending}
        onPress={() => qc.mutate({ result: "pass" })}
      >
        {t("pass")}
      </Button>
      <div className="flex flex-col gap-2 border-t border-separator pt-3">
        <TextField value={note} onChange={setNote}>
          <Label>{t("sendBackNote")}</Label>
          <TextArea rows={2} />
          <Description>{t("sendBackHint")}</Description>
        </TextField>
        <Button
          variant="danger-soft"
          className="self-start"
          isDisabled={note.trim() === "" || qc.isPending}
          isPending={qc.isPending && qc.variables?.result === "send_back"}
          onPress={() => qc.mutate({ result: "send_back", note: note.trim() })}
        >
          {t("sendBack")}
        </Button>
      </div>
    </Panel>
  );
}

function ReadyToCollect({ job }: { job: StaffJob }) {
  const t = useTranslations("jobDetail");
  const collect = useJobChange(job, () =>
    dataOrThrow(api.POST("/api/admin/jobs/{id}/collect", { params: { path: { id: job.id } } })),
  );
  return (
    <Panel title={t("readyFor", { name: job.customer.name })} body={t("readyBody")} tone="good">
      <ScreenProblem messages={MESSAGES} error={collect.error} />
      <div className="flex flex-wrap gap-3">
        {job.can.checkout && (
          <Link href={`/jobs/${job.id}/checkout`} className={buttonVariants({ variant: "primary" })}>
            {t("counterCheckout")}
          </Link>
        )}
        {job.can.collect && (
          <Button variant="secondary" isPending={collect.isPending} onPress={() => collect.mutate(undefined)}>
            {t("collect")}
          </Button>
        )}
      </div>
    </Panel>
  );
}
