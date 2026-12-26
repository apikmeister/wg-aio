"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, Description, Label, RadioGroup, TextArea, TextField } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ExtendSteps } from "@/components/board/extend-steps";
import { RadioOption } from "@/components/customer-fields";
import { HandedBack, Overpaid } from "@/components/jobs/handed-back";
import { Panel } from "@/components/jobs/panel";
import { PhotoGrid } from "@/components/jobs/photo-grid";
import { PhotoUpload } from "@/components/photo-upload";
import { ScreenProblem } from "@/components/problem-state";
import { RaiseRefund, offersRefund } from "@/components/refunds/raise-refund";
import { api, dataOrThrow } from "@/lib/api/browser";
import { formatMyt } from "@/lib/demo-time";
import { useFocusWhen } from "@/lib/focus";
import { formatRm } from "@/lib/format";
import { STEP_MIN, staffJobKey } from "@/lib/jobs";
import type { StaffJob } from "@/lib/jobs";
import { useDuration } from "@/lib/labels";

function useJobChange<V, R>(job: StaffJob, call: (vars: V) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: call,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: staffJobKey(job.id) }),
  });
}

export function JobActions(props: { job: StaffJob; canCheckIn: boolean }) {
  return (
    <>
      <OpenProblems job={props.job} />
      <StepActions {...props} />
    </>
  );
}

// first on the page at every step, so QC isn't passed without seeing them
function OpenProblems({ job }: { job: StaffJob }) {
  const t = useTranslations("jobDetail");
  const locale = useLocale();
  const handled = useJobChange(job, (problemId: string) =>
    dataOrThrow(
      api.POST("/api/admin/jobs/{id}/problems/{problemId}/handled", { params: { path: { id: job.id, problemId } } }),
    ),
  );
  if (job.openProblems.length === 0) return null;
  return (
    <Panel title={t("openProblems", { count: job.openProblems.length })} tone="danger">
      <ul className="flex flex-col divide-y divide-separator">
        {job.openProblems.map((p) => (
          <li key={p.id} className="flex flex-col items-start gap-2 py-3 first:pt-0 last:pb-0">
            <p className="font-medium break-words">{p.note || t("photoOnly")}</p>
            <p className="text-sm text-muted">
              {t("reportedBy", { who: p.by?.name ?? t("platform"), time: formatMyt(p.at, locale) })}
            </p>
            {job.can.handleProblem && (
              <Button
                variant="secondary"
                size="sm"
                isDisabled={handled.isPending}
                isPending={handled.isPending && handled.variables === p.id}
                onPress={() => handled.mutate(p.id)}
              >
                {t("markHandled")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <ScreenProblem messages="jobDetail" error={handled.error} />
    </Panel>
  );
}

function StepActions({ job, canCheckIn }: { job: StaffJob; canCheckIn: boolean }) {
  const t = useTranslations("jobDetail");
  const latest = job.agreedWork[0];
  // the step this person moved it on from; focus follows them to the next panel, never a change by someone else
  const [movedFrom, setMovedFrom] = useState<StaffJob["step"] | null>(null);
  const onMove = () => setMovedFrom(job.step);
  const arrived = movedFrom !== null && movedFrom !== job.step;
  switch (job.step) {
    case "checked_in":
      if (latest?.awaitingCustomer) {
        return (
          <Panel title={t("awaitingApproval", { name: job.customer.name, version: latest.version })} tone="warning" />
        );
      }
      if (latest?.status === "agreed" && job.can.assign) return <AssignDetailer job={job} onMove={onMove} />;
      return (
        <Panel title={t("atCheckIn")} body={t("atCheckInBody")}>
          {canCheckIn && (
            // a full page load, as every way into Check-in is
            <a href={`/check-in?job=${job.id}`} className={`${buttonVariants({ variant: "primary" })} self-start`}>
              {t("finishCheckIn")}
            </a>
          )}
        </Panel>
      );
    case "in_progress":
      return (
        <>
          <SentBack job={job} arrived={arrived && movedFrom === "qc"} />
          {job.can.assign && <AssignDetailer job={job} arrived={arrived && movedFrom === "checked_in"} />}
          {job.can.extend && <ExtendForm job={job} />}
        </>
      );
    case "qc":
      return job.can.qc ? <QualityCheck job={job} onMove={onMove} /> : <Panel title={t("waitingForQc")} />;
    case "ready":
      return <ReadyToCollect job={job} arrived={arrived} />;
    case "collected":
      return <HandedBack job={job} />;
    default:
      return <Panel title={t("cancelled")} />;
  }
}

function SentBack({ job, arrived }: { job: StaffJob; arrived: boolean }) {
  const t = useTranslations("jobDetail");
  const heading = useFocusWhen(true, !arrived);
  const last = job.timeline.findLast((e) => e.kind === "qc_send_back" || e.kind === "qc_pass");
  if (last?.kind !== "qc_send_back") return null;
  return (
    <Panel title={t("sentBack", { name: job.detailer?.name ?? "" })} tone="danger" headingRef={heading}>
      {last.note && <p className="break-words">{last.note}</p>}
    </Panel>
  );
}

function AssignDetailer({ job, arrived = false, onMove }: { job: StaffJob; arrived?: boolean; onMove?: () => void }) {
  const t = useTranslations("jobDetail");
  const [picked, setPicked] = useState<string | null>(null);
  const assign = useJobChange(job, (detailerLoginId: string) =>
    dataOrThrow(
      api.POST("/api/admin/jobs/{id}/assign", { params: { path: { id: job.id } }, body: { detailerLoginId } }),
    ),
  );
  // Assign turns itself off once it's done, so focus goes up to the heading
  const heading = useFocusWhen(arrived || assign.isSuccess, false);
  const done = assign.isSuccess ? job.detailers.find((d) => d.id === assign.variables)?.name : undefined;
  return (
    <Panel title={t("detailer")} headingRef={heading}>
      {job.detailers.length === 0 ? (
        <p className="text-sm text-muted">{t("noDetailers")}</p>
      ) : (
        <RadioGroup
          aria-label={t("detailer")}
          value={picked ?? job.detailer?.id ?? null}
          onChange={setPicked}
          className="flex flex-wrap gap-x-5 gap-y-2 pointer-coarse:gap-y-0"
        >
          {job.detailers.map((d) => (
            <RadioOption key={d.id} value={d.id}>
              {d.name}
            </RadioOption>
          ))}
        </RadioGroup>
      )}
      {done && <p className="text-sm font-medium">{t("assigned", { name: done })}</p>}
      <ScreenProblem messages="jobDetail" error={assign.error} />
      <Button
        variant="primary"
        className="self-start"
        isDisabled={!picked || picked === job.detailer?.id}
        isPending={assign.isPending}
        onPress={() => picked && assign.mutate(picked, { onSuccess: () => onMove?.() })}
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
  const result = extend.data;
  return (
    <Panel title={tBoard("extend")} body={tBoard("extendHint")} live={false}>
      <form
        aria-label={tBoard("extend")}
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          extend.mutate(steps);
        }}
      >
        <ExtendSteps steps={steps} onChange={setSteps} />
        {result && (
          <div role="status" className="flex flex-col gap-1 text-sm font-medium">
            <p>{t("extendedTo", { time: formatMyt(result.end, locale, "time") })}</p>
            {result.moved.map((m) => (
              <p key={m.bookingId}>{t("bookingMoved", { bay: m.bayCode })}</p>
            ))}
            {result.clash && <p>{t("bookingClash")}</p>}
          </div>
        )}
        <ScreenProblem messages="jobDetail" error={extend.error} />
        <Button type="submit" variant="primary" size="sm" className="self-start" isPending={extend.isPending}>
          {tBoard("extendBy", { duration: duration(steps * STEP_MIN) })}
        </Button>
      </form>
    </Panel>
  );
}

function QualityCheck({ job, onMove }: { job: StaffJob; onMove: () => void }) {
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
        ownerId={job.id}
        purpose="job_after"
        texts={{
          add: t("addAfterPhotos"),
          uploading: (progress) => t("uploading", progress),
          wrongType: t("wrongType"),
          failed: t("uploadFailed"),
        }}
        onSettled={() => queryClient.invalidateQueries({ queryKey: staffJobKey(job.id) })}
      />
      <ScreenProblem messages="jobDetail" error={qc.error} />
      <Button
        variant="primary"
        className="self-start"
        isPending={qc.isPending && qc.variables?.result === "pass"}
        isDisabled={after.length === 0 || qc.isPending}
        onPress={() => qc.mutate({ result: "pass" }, { onSuccess: onMove })}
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
          onPress={() => qc.mutate({ result: "send_back", note: note.trim() }, { onSuccess: onMove })}
        >
          {t("sendBack")}
        </Button>
      </div>
    </Panel>
  );
}

function ReadyToCollect({ job, arrived }: { job: StaffJob; arrived: boolean }) {
  const t = useTranslations("jobDetail");
  const heading = useFocusWhen(true, !arrived);
  const paid = job.can.collect && job.amountDueSen === 0;
  return (
    <Panel title={t("readyFor", { name: job.customer.name })} body={t("readyBody")} tone="good" headingRef={heading}>
      <div className="flex flex-wrap items-start gap-3">
        {job.can.checkout && (
          <Link
            href={`/jobs/${job.id}/checkout`}
            className={buttonVariants({ variant: paid ? "secondary" : "primary" })}
          >
            {t("counterCheckout")}
          </Link>
        )}
      </div>
      <CollectButton job={job} />
    </Panel>
  );
}

export function CollectButton({ job }: { job: StaffJob }) {
  const t = useTranslations("jobDetail");
  const locale = useLocale();
  const collect = useJobChange(job, () =>
    dataOrThrow(api.POST("/api/admin/jobs/{id}/collect", { params: { path: { id: job.id } } })),
  );
  if (!job.can.collect || job.step !== "ready") return null;
  const due = job.amountDueSen ?? 0;
  return (
    <div className="flex flex-col items-start gap-2">
      {due > 0 && <p className="text-sm text-muted">{t("collectBlocked", { amount: formatRm(due, locale) })}</p>}
      <Overpaid job={job} />
      <ScreenProblem messages="jobDetail" error={collect.error} />
      <Button
        variant={due > 0 ? "secondary" : "primary"}
        isDisabled={due > 0}
        isPending={collect.isPending}
        onPress={() => collect.mutate(undefined)}
      >
        {t("collect")}
      </Button>
    </div>
  );
}

// a Branch Manager asks the Owner to refund a collected Job
export function JobRefund({ job }: { job: StaffJob }) {
  const t = useTranslations("refundRaise");
  const queryClient = useQueryClient();
  const state = job.refund;
  if (!offersRefund(state)) return null;
  return (
    <Panel title={t("title")}>
      <RaiseRefund
        on={{ jobId: job.id }}
        state={state}
        onRaised={() => queryClient.invalidateQueries({ queryKey: staffJobKey(job.id) })}
      />
    </Panel>
  );
}
