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
import { Plate } from "@/components/plate";
import { ProblemState, ScreenProblem } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { localName } from "@/lib/club";
import { formatMyt, formatMytRange } from "@/lib/demo-time";
import { useFocusWhen } from "@/lib/focus";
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
  const [sent, setSent] = useState(false);
  const photo = useJobUpload(job.id, "job_progress");

  return (
    <div className="flex w-full max-w-xl flex-col gap-5">
      <div className="flex flex-col gap-3">
        <BackLink />
        {/* which car, and where it stands */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h1 className="wg-display text-3xl font-bold break-words">
            {job.vehicle.plate ? <Plate size="hero">{job.vehicle.plate}</Plate> : vehicleLine(job.vehicle)}
          </h1>
          <p className="wg-display text-3xl font-bold tabular-nums">{t("bay", { code: job.bay.code })}</p>
        </div>
        <div className="flex flex-col">
          {job.vehicle.plate && <p className="font-medium break-words">{vehicleLine(job.vehicle)}</p>}
          <p className="text-sm text-muted tabular-nums">
            {t("job", { code: job.code })} · {formatMyt(job.start, locale, "date")} ·{" "}
            {formatMytRange(job.start, job.end, locale)}
          </p>
        </div>
        <StepDots stage={job.stage} />
      </div>

      {job.step === "in_progress" && <NextStep jobId={job.id} onSent={() => setSent(true)} />}
      <StageState stage={job.stage} arrived={sent} />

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
          <AddedPhotos ids={photo.added} />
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
function NextStep({ jobId, onSent }: { jobId: string; onSent: () => void }) {
  const t = useTranslations("myJobs");
  const queryClient = useQueryClient();
  const [waiting, setWaiting] = useState(false);
  const { mutate, isPending, error } = useMutation({
    mutationFn: () =>
      dataOrThrow(api.POST("/api/admin/jobs/{id}/advance", { params: { path: { id: jobId } }, keepalive: true })),
    onSuccess: onSent,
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

function StageState({ stage, arrived }: { stage: DetailerStage; arrived: boolean }) {
  const t = useTranslations("myJobs");
  const heading = useFocusWhen(arrived && stage === "qc", false);
  if (stage === "qc") {
    return <Panel title={t("waitingTitle")} body={t("waitingBody")} tone="good" headingRef={heading} />;
  }
  if (stage === "check_in" || stage === "agreed_work") {
    return <Panel title={t("notStartedTitle")} body={t("notStartedBody")} />;
  }
  if (stage === "ready") return <Panel title={t("readyTitle")} body={t("readyBody")} tone="good" />;
  if (stage === "collected") return <Panel title={t("collectedTitle")} body={t("collectedBody")} />;
  if (stage === "cancelled") return <Panel title={t("cancelledTitle")} tone="danger" />;
  return null;
}

// a job_progress or job_problem upload, one file after another; keeps the ids of the photos recorded
function useJobUpload(jobId: string, purpose: "job_progress" | "job_problem") {
  const queryClient = useQueryClient();
  const [wrongType, setWrongType] = useState(false);
  const [added, setAdded] = useState<string[]>([]);
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files) {
        const { id } = await uploadPhoto(jobId, file, purpose);
        setAdded((had) => [...had, id]);
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: jobKey(jobId) }),
  });
  const picked = (e: ChangeEvent<HTMLInputElement>) => {
    const { files, allPhotos } = takePicked(e);
    if (files.length === 0) return;
    setWrongType(!allPhotos);
    if (allPhotos) upload.mutate(files);
  };
  return { upload, wrongType, added, picked };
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

// proof the photo went through, next to the button that took it
function AddedPhotos({ ids }: { ids: string[] }) {
  const t = useTranslations("myJobs");
  const shown = usePhotoLinks(ids.map((id) => ({ id })));
  if (ids.length === 0) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-2">
      {shown.slice(-4).map((p) => (
        // eslint-disable-next-line @next/next/no-img-element -- a presigned link straight from the bucket
        <img key={p.id} src={p.url} alt="" className="size-12 rounded-[6px] border border-border object-cover" />
      ))}
      <span className="text-sm font-medium">{t("photosAdded", { count: ids.length })}</span>
    </div>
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

const REASONS = ["damage", "time", "supplies", "equipment"] as const;

function ProblemForm({ jobId, onCancel, onSent }: { jobId: string; onCancel: () => void; onSent: () => void }) {
  const t = useTranslations("myJobs");
  const inputId = useId();
  const [reason, setReason] = useState<string | null>(null);
  const [details, setDetails] = useState("");
  const { upload, wrongType, added: photoIds, picked } = useJobUpload(jobId, "job_problem");
  // a wet hand can tap a reason or send a photo; typing is extra
  const note = [reason, details.trim()].filter(Boolean).join(": ");
  const ready = note !== "" || photoIds.length > 0;
  const send = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/admin/jobs/{id}/problems", {
          params: { path: { id: jobId } },
          body: { ...(note ? { note } : {}), ...(photoIds.length ? { photoIds } : {}) },
        }),
      ),
    onSuccess: onSent,
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) send.mutate();
  };

  return (
    <form
      aria-label={t("problemTitle")}
      onSubmit={submit}
      className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-4"
    >
      <h2 className="wg-display text-base font-bold">{t("problemTitle")}</h2>
      <div role="group" aria-label={t("problemNote")} className="flex flex-wrap gap-2">
        {REASONS.map((r) => {
          const text = t(`reasons.${r}`);
          const on = reason === text;
          return (
            <button
              key={r}
              type="button"
              aria-pressed={on}
              onClick={() => setReason(on ? null : text)}
              className={`min-h-11 cursor-pointer rounded-full border px-4 text-sm font-medium ${
                on ? "border-foreground bg-foreground text-background" : "border-border hover:bg-default"
              }`}
            >
              {text}
            </button>
          );
        })}
      </div>
      <TextField value={details} onChange={setDetails}>
        <Label>{t("problemDetails")}</Label>
        <TextArea rows={2} />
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
          onChange={(e) => picked(e)}
        />
        <AddedPhotos ids={photoIds} />
      </div>
      <UploadNotes upload={upload} wrongType={wrongType} />
      <ScreenProblem messages="myJobs" error={send.error} />
      <div className="flex gap-3">
        <Button type="submit" variant="primary" isDisabled={!ready || upload.isPending} isPending={send.isPending}>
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
