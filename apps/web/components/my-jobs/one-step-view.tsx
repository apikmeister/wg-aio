"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { Alert, Button, Label, TextArea, TextField } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Fact, Facts } from "@/components/facts";
import { Panel } from "@/components/jobs/panel";
import { PhotoGrid } from "@/components/jobs/photo-grid";
import { ProblemState, ScreenProblem } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { localName } from "@/lib/club";
import { formatMyt, formatMytRange } from "@/lib/demo-time";
import { useDuration } from "@/lib/labels";
import { POLL_MS } from "@/lib/jobs";
import type { DetailerJob, DetailerStage } from "@/lib/jobs";
import { usePhotoLinks } from "@/lib/photo-links";
import { PHOTO_TYPES, takePicked, uploadPhoto } from "@/lib/uploads";
import { myJobsKey } from "./my-jobs-screen";
import { StepDots, vehicleLine } from "./parts";

const jobKey = (id: string) => [...myJobsKey, id];

export function OneStepView({ id }: { id: string }) {
  const t = useTranslations("myJobs");
  const tStates = useTranslations("states");
  // the Branch moves the Job on too, so keep watching while the tab is visible
  const read = useQuery({
    queryKey: jobKey(id),
    queryFn: () =>
      dataOrThrow(api.GET("/api/admin/my-jobs/{id}", { params: { path: { id } } })) as Promise<DetailerJob>,
    refetchInterval: POLL_MS,
  });

  if (read.isPending) return <PageSkeleton label={tStates("loading")} rows={4} />;
  if (read.isError && !read.data) {
    const slug = problemInfo(read.error).slug;
    if (slug === "forbidden") return <EmptyState title={t("refused")} action={<BackLink />} />;
    if (slug === "not-found") return <EmptyState title={t("notFound")} action={<BackLink />} />;
    return <ProblemState error={read.error} onRetry={() => void read.refetch()} />;
  }
  return <JobView job={read.data} />;
}

function BackLink() {
  const t = useTranslations("myJobs");
  // a plain link, so the list page drops the camera again
  return (
    <a
      href="/my-jobs"
      className="inline-flex min-h-11 items-center text-sm font-medium text-muted underline-offset-4 hover:underline"
    >
      ← {t("allJobs")}
    </a>
  );
}

const CLOSED: DetailerJob["step"][] = ["collected", "cancelled"];

function JobView({ job }: { job: DetailerJob }) {
  const t = useTranslations("myJobs");
  const locale = useLocale();
  const [reporting, setReporting] = useState(false);
  const [reported, setReported] = useState(false);
  const photo = useJobUpload(job.id, "job_progress");

  return (
    <div className="flex w-full max-w-xl flex-col gap-5">
      <div className="flex flex-col gap-3">
        <BackLink />
        <p className="text-sm text-muted tabular-nums">
          {t("job", { code: job.code })} · {t("bay", { code: job.bay.code })} · {formatMyt(job.start, locale, "date")} ·{" "}
          {formatMytRange(job.start, job.end, locale)}
        </p>
        <h1 className="wg-display text-4xl font-bold break-words">{t(`step.${job.stage}`)}</h1>
        <StepDots stage={job.stage} />
      </div>

      {job.step === "in_progress" && <NextStep jobId={job.id} />}
      <StageState stage={job.stage} />

      {!CLOSED.includes(job.step) && (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <PhotoButton photo={photo} />
            <Button
              variant="secondary"
              size="lg"
              fullWidth
              aria-expanded={reporting}
              onPress={() => {
                setReported(false);
                setReporting(!reporting);
              }}
            >
              {t("problem")}
            </Button>
          </div>
          <UploadNotes upload={photo.upload} wrongType={photo.wrongType} />
          {reporting && (
            <ProblemForm
              jobId={job.id}
              onCancel={() => setReporting(false)}
              onSent={() => {
                setReporting(false);
                setReported(true);
              }}
            />
          )}
          {reported && (
            <Alert status="success">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Title>{t("problemSent")}</Alert.Title>
              </Alert.Content>
            </Alert>
          )}
        </div>
      )}

      <JobDetails job={job} />
      <JobPhotos job={job} />
    </div>
  );
}

const UNDO_MS = 5000;

// a wet or gloved tap can be taken back for a few seconds; nothing is sent until then
function NextStep({ jobId }: { jobId: string }) {
  const t = useTranslations("myJobs");
  const queryClient = useQueryClient();
  const [waiting, setWaiting] = useState(false);
  const { mutate, isPending, error } = useMutation({
    mutationFn: () =>
      dataOrThrow(api.POST("/api/admin/jobs/{id}/advance", { params: { path: { id: jobId } }, keepalive: true })),
    onSettled: () => queryClient.invalidateQueries({ queryKey: myJobsKey }),
  });
  const unsent = useRef(false);

  useEffect(() => {
    if (!waiting) return;
    const send = () => {
      if (!unsent.current) return;
      unsent.current = false;
      mutate();
      setWaiting(false);
    };
    const timer = setTimeout(send, UNDO_MS);
    // leaving the page isn't an undo
    window.addEventListener("pagehide", send);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pagehide", send);
      send();
    };
  }, [waiting, mutate]);

  const undo = () => {
    unsent.current = false;
    setWaiting(false);
  };
  return (
    <>
      <Button
        variant="primary"
        size="lg"
        fullWidth
        isPending={waiting || isPending}
        onPress={() => {
          unsent.current = true;
          setWaiting(true);
        }}
        className="h-14 text-lg"
      >
        {t(waiting || isPending ? "sendingToQc" : "next")}
      </Button>
      {waiting && (
        <div role="status" className="flex items-center justify-between gap-3">
          <p className="text-sm">{t("undoHint")}</p>
          <Button variant="secondary" size="lg" className="shrink-0" onPress={undo}>
            {t("undo")}
          </Button>
        </div>
      )}
      <ScreenProblem messages="myJobs" error={error} />
    </>
  );
}

function StageState({ stage }: { stage: DetailerStage }) {
  const t = useTranslations("myJobs");
  if (stage === "qc") return <Panel title={t("waitingTitle")} body={t("waitingBody")} tone="good" />;
  if (stage === "check_in" || stage === "agreed_work") {
    return <Panel title={t("notStartedTitle")} body={t("notStartedBody")} />;
  }
  if (stage === "ready") return <Panel title={t("readyTitle")} body={t("readyBody")} tone="good" />;
  if (stage === "collected") return <Panel title={t("collectedTitle")} body={t("collectedBody")} />;
  if (stage === "cancelled") return <Panel title={t("cancelledTitle")} tone="danger" />;
  return null;
}

// a job_progress or job_problem upload, one file after another; gives back the recorded photo ids
function useJobUpload(jobId: string, purpose: "job_progress" | "job_problem") {
  const queryClient = useQueryClient();
  const [wrongType, setWrongType] = useState(false);
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      const ids: string[] = [];
      for (const file of files) ids.push((await uploadPhoto(jobId, file, purpose)).id);
      return ids;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: jobKey(jobId) }),
  });
  const picked = (e: ChangeEvent<HTMLInputElement>, then?: (ids: string[]) => void) => {
    const { files, allPhotos } = takePicked(e);
    if (files.length === 0) return;
    setWrongType(!allPhotos);
    if (allPhotos) upload.mutate(files, then ? { onSuccess: then } : {});
  };
  return { upload, wrongType, picked };
}

function UploadNotes({ upload, wrongType }: Pick<ReturnType<typeof useJobUpload>, "upload" | "wrongType">) {
  const t = useTranslations("myJobs");
  return (
    <>
      {upload.isPending && (
        <p role="status" className="text-sm text-muted">
          {t("uploading")}
        </p>
      )}
      {wrongType && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{t("wrongType")}</Alert.Title>
          </Alert.Content>
        </Alert>
      )}
      <ScreenProblem messages="myJobs" error={upload.error} />
    </>
  );
}

function PhotoButton({ photo }: { photo: ReturnType<typeof useJobUpload> }) {
  const t = useTranslations("myJobs");
  const inputId = useId();
  return (
    <>
      <label
        htmlFor={inputId}
        className={`${buttonVariants({ variant: "secondary", size: "lg", fullWidth: true })} cursor-pointer`}
      >
        {t("photo")}
      </label>
      {/* capture opens the back camera on a phone; a laptop gets the file picker */}
      <input
        id={inputId}
        type="file"
        accept={PHOTO_TYPES.join(",")}
        capture="environment"
        className="sr-only"
        disabled={photo.upload.isPending}
        onChange={(e) => photo.picked(e)}
      />
    </>
  );
}

function ProblemForm({ jobId, onCancel, onSent }: { jobId: string; onCancel: () => void; onSent: () => void }) {
  const t = useTranslations("myJobs");
  const inputId = useId();
  const [note, setNote] = useState("");
  const [photoIds, setPhotoIds] = useState<string[]>([]);
  const { upload, wrongType, picked } = useJobUpload(jobId, "job_problem");
  const send = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/admin/jobs/{id}/problems", {
          params: { path: { id: jobId } },
          body: { note: note.trim(), ...(photoIds.length ? { photoIds } : {}) },
        }),
      ),
    onSuccess: onSent,
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (note.trim()) send.mutate();
  };

  return (
    <form
      aria-label={t("problemTitle")}
      onSubmit={submit}
      className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-4"
    >
      <h2 className="wg-display text-base font-bold">{t("problemTitle")}</h2>
      <TextField value={note} onChange={setNote} isRequired>
        <Label>{t("problemNote")}</Label>
        <TextArea rows={3} />
      </TextField>
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor={inputId} className={`${buttonVariants({ variant: "tertiary", size: "sm" })} cursor-pointer`}>
          {t("addPhotos")}
        </label>
        <input
          id={inputId}
          type="file"
          accept={PHOTO_TYPES.join(",")}
          capture="environment"
          multiple
          className="sr-only"
          disabled={upload.isPending}
          onChange={(e) => picked(e, (ids) => setPhotoIds((had) => [...had, ...ids]))}
        />
        {photoIds.length > 0 && (
          <span className="text-sm text-muted">{t("photosAdded", { count: photoIds.length })}</span>
        )}
      </div>
      <UploadNotes upload={upload} wrongType={wrongType} />
      <ScreenProblem messages="myJobs" error={send.error} />
      <div className="flex gap-3">
        <Button
          type="submit"
          variant="primary"
          isDisabled={!note.trim() || upload.isPending}
          isPending={send.isPending}
        >
          {t("send")}
        </Button>
        <Button variant="ghost" onPress={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}

function JobDetails({ job }: { job: DetailerJob }) {
  const t = useTranslations("myJobs");
  const duration = useDuration();
  const locale = useLocale();
  return (
    <>
      <section className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-4">
        <Facts>
          <Fact label={t("customer")}>{job.customer.firstName}</Fact>
          <Fact label={t("plate")}>
            <span className="wg-display tracking-wide">{job.vehicle.plate ?? "—"}</span>
          </Fact>
          <div className="col-span-2">
            <Fact label={t("vehicle")}>{vehicleLine(job.vehicle)}</Fact>
          </div>
        </Facts>
        {job.damageNotes && (
          <div className="flex flex-col">
            <span className="text-xs text-muted">{t("damageNotes")}</span>
            <p className="break-words">{job.damageNotes}</p>
          </div>
        )}
      </section>
      <Panel title={t("agreedWork")} live={false}>
        <ul className="flex flex-col divide-y divide-separator">
          {job.agreedWork.lines.map((line, i) => (
            <li key={i} className="flex items-baseline justify-between gap-3 py-2">
              <span className="min-w-0 break-words">
                {line.name ? localName(line.name, locale) : (line.customDescription ?? "")}
              </span>
              <span className="shrink-0 text-sm text-muted tabular-nums">{duration(line.durationMin)}</span>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}

function JobPhotos({ job }: { job: DetailerJob }) {
  const t = useTranslations("myJobs");
  const shown = usePhotoLinks(job.photos);
  const isBefore = (p: { purpose: string }) => p.purpose === "job_before";
  const alt = (n: number) => t("photoAlt", { n });
  return (
    <>
      {job.photos.some(isBefore) && (
        <Panel title={t("beforePhotos")} live={false}>
          <PhotoGrid photos={shown.filter(isBefore)} alt={alt} />
        </Panel>
      )}
      {job.photos.some((p) => !isBefore(p)) && (
        <Panel title={t("progressPhotos")} live={false}>
          <PhotoGrid photos={shown.filter((p) => !isBefore(p))} alt={alt} />
        </Panel>
      )}
    </>
  );
}
