"use client";

import { useId, useState } from "react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { Alert, Button, Label, TextArea, TextField } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Panel } from "@/components/jobs/panel";
import { PhotoGrid } from "@/components/jobs/photo-grid";
import { ProblemState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { localName } from "@/lib/club";
import { detailerStep, POLL_MS } from "@/lib/jobs";
import type { DetailerJob, JobPhoto } from "@/lib/jobs";
import { isPhotoType, PHOTO_TYPES, uploadJobPhoto } from "@/lib/uploads";
import { myJobsKey } from "./my-jobs-screen";
import { bayTime, Card, MyJobsProblem, StepDots, vehicleLine } from "./parts";

const jobKey = (id: string) => [...myJobsKey, id];

export function OneStepView({ id }: { id: string }) {
  const t = useTranslations("myJobs");
  const tStates = useTranslations("states");
  const read = useQuery({
    queryKey: jobKey(id),
    queryFn: () =>
      dataOrThrow(api.GET("/api/admin/my-jobs/{id}", { params: { path: { id } } })) as Promise<DetailerJob>,
    // while QC is someone else's move, watch for it
    refetchInterval: (query) => (query.state.data?.step === "qc" ? POLL_MS : false),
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
    <a href="/my-jobs" className="text-sm font-medium text-muted underline-offset-4 hover:underline">
      ← {t("allJobs")}
    </a>
  );
}

const OPEN_FOR_PHOTOS = ["check_in", "agreed_work", "in_progress", "qc", "ready"];

function JobView({ job }: { job: DetailerJob }) {
  const t = useTranslations("myJobs");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [reporting, setReporting] = useState(false);
  const [reported, setReported] = useState(false);
  const step = detailerStep(job);
  const photo = useJobUpload(job.id, "job_progress");

  const refresh = () => queryClient.invalidateQueries({ queryKey: myJobsKey });
  const advance = useMutation({
    mutationFn: () => dataOrThrow(api.POST("/api/admin/jobs/{id}/advance", { params: { path: { id: job.id } } })),
    onSuccess: (moved) => {
      queryClient.setQueryData<DetailerJob>(jobKey(job.id), (old) => (old ? { ...old, step: moved.step } : old));
    },
    onSettled: refresh,
  });

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-5">
      <div className="flex flex-col gap-3">
        <BackLink />
        <p className="text-sm text-muted tabular-nums">
          {t("job", { code: job.code })} · {t("bay", { code: job.bay.code })} · {bayTime(job, locale)}
        </p>
        <h1 className="wg-display text-4xl font-bold break-words">{t(`step.${step}`)}</h1>
        <StepDots step={step} />
      </div>

      {step === "in_progress" && (
        <Button
          variant="primary"
          size="lg"
          fullWidth
          isPending={advance.isPending}
          onPress={() => advance.mutate()}
          className="h-14 text-lg"
        >
          {t("next")}
        </Button>
      )}
      <MyJobsProblem error={advance.error} />
      <StepState step={step} />

      {OPEN_FOR_PHOTOS.includes(step) && (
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

function StepState({ step }: { step: ReturnType<typeof detailerStep> }) {
  const t = useTranslations("myJobs");
  if (step === "qc") return <Panel title={t("waitingTitle")} body={t("waitingBody")} tone="good" />;
  if (step === "check_in" || step === "agreed_work") {
    return <Panel title={t("notStartedTitle")} body={t("notStartedBody")} />;
  }
  if (step === "ready") return <Panel title={t("readyTitle")} body={t("readyBody")} tone="good" />;
  if (step === "collected") return <Panel title={t("collectedTitle")} body={t("collectedBody")} />;
  if (step === "cancelled") return <Panel title={t("cancelledTitle")} tone="danger" />;
  return null;
}

// a job_progress or job_problem upload, one file at a time; returns the recorded photo ids
function useJobUpload(jobId: string, purpose: "job_progress" | "job_problem") {
  const queryClient = useQueryClient();
  const [wrongType, setWrongType] = useState(false);
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      const ids: string[] = [];
      for (const file of files) ids.push((await uploadJobPhoto(jobId, file, purpose)).id);
      return ids;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: jobKey(jobId) }),
  });
  const picked = (e: ChangeEvent<HTMLInputElement>, then?: (ids: string[]) => void) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (files.length === 0) return;
    const ok = files.every((f) => isPhotoType(f.type));
    setWrongType(!ok);
    if (ok) upload.mutate(files, then ? { onSuccess: then } : {});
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
      <MyJobsProblem error={upload.error} />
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

const MAX_PROBLEM_PHOTOS = 6;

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
      <TextField value={note} onChange={setNote} isRequired maxLength={1000}>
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
          className="sr-only"
          disabled={upload.isPending || photoIds.length >= MAX_PROBLEM_PHOTOS}
          onChange={(e) => picked(e, (ids) => setPhotoIds((had) => [...had, ...ids].slice(0, MAX_PROBLEM_PHOTOS)))}
        />
        {photoIds.length > 0 && (
          <span className="text-sm text-muted">{t("photosAdded", { count: photoIds.length })}</span>
        )}
      </div>
      <UploadNotes upload={upload} wrongType={wrongType} />
      <MyJobsProblem error={send.error} />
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
  const locale = useLocale();
  return (
    <>
      <section className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-4">
        <dl className="grid grid-cols-2 gap-3">
          <Fact label={t("customer")}>{job.customer.firstName}</Fact>
          <Fact label={t("plate")}>
            <span className="wg-display tracking-wide">{job.vehicle.plate ?? "—"}</span>
          </Fact>
          <div className="col-span-2">
            <Fact label={t("vehicle")}>{vehicleLine(job.vehicle)}</Fact>
          </div>
        </dl>
        {job.damageNotes && (
          <div className="flex flex-col">
            <span className="text-xs text-muted">{t("damageNotes")}</span>
            <p className="break-words">{job.damageNotes}</p>
          </div>
        )}
      </section>
      <Card label={t("agreedWork")}>
        <ul className="flex flex-col divide-y divide-separator">
          {job.agreedWork.lines.map((line, i) => (
            <li key={i} className="flex items-baseline justify-between gap-3 py-2">
              <span className="min-w-0 break-words">
                {line.name ? localName(line.name, locale) : (line.customDescription ?? "")}
              </span>
              <span className="shrink-0 text-sm text-muted tabular-nums">{t("minutes", { n: line.durationMin })}</span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-medium break-words">{children}</dd>
    </div>
  );
}

// links last 5 minutes; ask again a minute before they run out
const LINK_REFRESH_MS = 4 * 60_000;

function usePhotoLinks(photos: DetailerJob["photos"]): JobPhoto[] {
  const links = useQueries({
    queries: photos.map((p) => ({
      queryKey: ["admin", "photo-link", p.id],
      queryFn: () => dataOrThrow(api.GET("/api/admin/photos/{photoId}/link", { params: { path: { photoId: p.id } } })),
      staleTime: LINK_REFRESH_MS,
      refetchInterval: LINK_REFRESH_MS,
    })),
  });
  return photos.flatMap((p, i) => {
    const link = links[i]?.data;
    return link ? [{ ...p, ...link }] : [];
  });
}

function JobPhotos({ job }: { job: DetailerJob }) {
  const t = useTranslations("myJobs");
  const shown = usePhotoLinks(job.photos);
  const isBefore = (p: { purpose: string }) => p.purpose === "job_before";
  const alt = (n: number) => t("photoAlt", { n });
  return (
    <>
      {job.photos.some(isBefore) && (
        <Card label={t("beforePhotos")}>
          <PhotoGrid photos={shown.filter(isBefore)} alt={alt} />
        </Card>
      )}
      {job.photos.some((p) => !isBefore(p)) && (
        <Card label={t("progressPhotos")}>
          <PhotoGrid photos={shown.filter((p) => !isBefore(p))} alt={alt} />
        </Card>
      )}
    </>
  );
}
