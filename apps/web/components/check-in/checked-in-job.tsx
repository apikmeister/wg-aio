"use client";

import { useId, useState } from "react";
import type { ChangeEvent, ReactNode } from "react";
import Link from "next/link";
import { Alert, Button, Label, Radio, RadioGroup } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ProblemAlert, ProblemState } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { vehicleName } from "@/lib/club";
import { formatCount } from "@/lib/format";
import { POLL_MS, useSteadyLinks } from "@/lib/jobs";
import type { AdminJob, CheckInJob } from "@/lib/jobs";
import { isPhotoType, PHOTO_TYPES, uploadJobPhoto } from "@/lib/uploads";
import { AgreedWorkEditor } from "./agreed-work-editor";
import { checkInKey } from "./queries";

export function CheckedInJob({ id }: { id: string }) {
  const t = useTranslations("checkIn");
  const tStates = useTranslations("states");
  const read = useQuery({
    queryKey: checkInKey(id),
    queryFn: () =>
      dataOrThrow(api.GET("/api/admin/jobs/{id}/check-in", { params: { path: { id } } })) as Promise<CheckInJob>,
    // while the Customer decides on their phone
    refetchInterval: (query) => (query.state.data?.job.agreedWork.awaitingCustomer ? POLL_MS : false),
  });

  if (read.isPending) return <PageSkeleton label={tStates("loading")} rows={4} />;
  if (read.isError && !read.data) {
    const slug = problemInfo(read.error).slug;
    if (slug === "forbidden") return <EmptyState title={t("refused")} />;
    if (slug === "not-found") return <EmptyState title={t("jobNotFound")} />;
    return <ProblemState error={read.error} onRetry={() => void read.refetch()} />;
  }
  return <JobPanels data={read.data} />;
}

function JobPanels({ data }: { data: CheckInJob }) {
  const [dirty, setDirty] = useState(false);
  const work = data.job.agreedWork;
  return (
    <>
      <JobSummary data={data} />
      <BeforePhotos data={data} />
      <AgreedWorkEditor key={`${work.version}-${work.status}`} data={data} onDirty={setDirty} />
      <NextStep data={data} dirty={dirty} />
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="break-words font-medium">{children}</dd>
    </div>
  );
}

function JobSummary({ data }: { data: CheckInJob }) {
  const t = useTranslations("checkIn");
  const tSizes = useTranslations("club.sizes");
  const locale = useLocale();
  const { job, vehicle, customer } = data;
  return (
    <section className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="wg-display text-lg font-bold break-words">
          {customer.name} · {vehicleName(vehicle)}
        </h2>
        <span className="text-sm text-muted">{t("jobCode", { code: job.code })}</span>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Fact label={t("plate")}>{vehicle.plate ?? "—"}</Fact>
        <Fact label={t("sizeClass")}>{tSizes(job.sizeClass)}</Fact>
        <Fact label={t("mileage")}>{formatCount(job.mileageKm, locale)}</Fact>
        <Fact label={t("booking")}>{data.bookingCode ?? "—"}</Fact>
      </dl>
      {job.damageNotes && (
        <p className="text-sm">
          <span className="text-muted">{t("damageNotes")}: </span>
          {job.damageNotes}
        </p>
      )}
    </section>
  );
}

function BeforePhotos({ data }: { data: CheckInJob }) {
  const t = useTranslations("checkIn");
  const queryClient = useQueryClient();
  const headingId = useId();
  const inputId = useId();
  const photos = useSteadyLinks(data.photos);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [wrongType, setWrongType] = useState(false);

  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      setProgress({ done: 0, total: files.length });
      for (const [i, file] of files.entries()) {
        await uploadJobPhoto(data.job.id, file);
        setProgress({ done: i + 1, total: files.length });
      }
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: checkInKey(data.job.id) });
      setProgress(null);
    },
  });

  const picked = (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (files.length === 0) return;
    const ok = files.every((f) => isPhotoType(f.type));
    setWrongType(!ok);
    if (ok) upload.mutate(files);
  };

  const open = data.job.step === "checked_in";
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-5"
    >
      <h2 id={headingId} className="wg-display text-lg font-bold">
        {t("beforePhotos")}
      </h2>
      {photos.length > 0 ? (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {photos.map((p, i) => (
            <li key={p.id}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a presigned link straight from the bucket */}
              <img
                src={p.url}
                alt={t("photoAlt", { n: i + 1 })}
                className="aspect-square w-full rounded-[calc(var(--radius)-0.25rem)] border border-border object-cover"
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">{t("noPhotos")}</p>
      )}
      {open && (
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor={inputId} className={`${buttonVariants({ variant: "secondary" })} cursor-pointer`}>
            {t("addPhotos")}
          </label>
          <input
            id={inputId}
            type="file"
            accept={PHOTO_TYPES.join(",")}
            multiple
            className="sr-only"
            disabled={upload.isPending}
            onChange={picked}
          />
          {progress && (
            <span role="status" className="text-sm text-muted">
              {t("uploading", progress)}
            </span>
          )}
        </div>
      )}
      {wrongType && <ProblemAlert problem={{ slug: "upload-rejected" }} text={t("wrongType")} />}
      {upload.isError && (
        <ProblemAlert problem={problemInfo(upload.error)} text={t("uploadFailed")} onRetry={() => upload.reset()} />
      )}
    </section>
  );
}

type Send = "send_to_customer" | "confirmed_in_person";

function useJobChange<V, J>(data: CheckInJob, call: (vars: V) => Promise<J>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: call,
    onSuccess: (job) => {
      queryClient.setQueryData<CheckInJob>(checkInKey(data.job.id), (old) =>
        old ? { ...old, job: job as AdminJob } : old,
      );
      void queryClient.invalidateQueries({ queryKey: checkInKey(data.job.id) });
    },
  });
}

function NextStep({ data, dirty }: { data: CheckInJob; dirty: boolean }) {
  const t = useTranslations("checkIn");
  const { job, customer } = data;
  const work = job.agreedWork;
  const path = { params: { path: { id: job.id } } };
  const send = useJobChange(data, (mode: Send) =>
    dataOrThrow(api.POST("/api/admin/jobs/{id}/agreed-work/send", { ...path, body: { mode } })),
  );
  const revert = useJobChange(data, () => dataOrThrow(api.POST("/api/admin/jobs/{id}/agreed-work/revert", path)));
  const cancel = useJobChange(data, () =>
    dataOrThrow(api.POST("/api/admin/jobs/{id}/cancel", { ...path, body: { reason: "agreed_work_declined" } })),
  );
  const failed = [send, revert, cancel].find((m) => m.isError);
  const problem = failed ? <ProblemAlert problem={problemInfo(failed.error)} /> : null;

  if (job.step === "cancelled") return <Done text={t("cancelledDone")} />;
  if (job.step !== "checked_in") {
    const detailer = data.detailers.find((d) => d.id === job.assignedDetailerId)?.name ?? "";
    return <Done text={t("inProgressWith", { name: detailer })} good />;
  }

  if (work.status === "declined") {
    return (
      <Panel title={t("declined", { name: customer.name })} tone="danger">
        <p className="text-sm text-muted">{t("declinedBody")}</p>
        {problem}
        <div className="flex flex-wrap gap-3">
          <Button
            variant="primary"
            isPending={revert.isPending}
            isDisabled={cancel.isPending}
            onPress={() => revert.mutate(undefined)}
          >
            {t("revert")}
          </Button>
          <Button
            variant="danger"
            isPending={cancel.isPending}
            isDisabled={revert.isPending}
            onPress={() => cancel.mutate(undefined)}
          >
            {t("cancel")}
          </Button>
        </div>
      </Panel>
    );
  }

  if (work.status === "agreed") return <AssignDetailer data={data} />;

  const noPhoto = data.photos.length === 0;
  const blocked = noPhoto || dirty;
  return (
    <Panel title={work.awaitingCustomer ? t("waiting", { name: customer.name }) : t("sendTitle")}>
      {!work.awaitingCustomer && <p className="text-sm text-muted">{t("sendBody")}</p>}
      {noPhoto && <p className="text-sm font-medium">{t("needPhoto")}</p>}
      {dirty && <p className="text-sm font-medium">{t("saveFirst")}</p>}
      {problem}
      <div className="flex flex-wrap gap-3">
        {!work.awaitingCustomer && (
          <Button
            variant="primary"
            isDisabled={blocked || send.isPending}
            isPending={send.isPending && send.variables === "send_to_customer"}
            onPress={() => send.mutate("send_to_customer")}
          >
            {t("sendToCustomer")}
          </Button>
        )}
        <Button
          variant="secondary"
          isDisabled={blocked || send.isPending}
          isPending={send.isPending && send.variables === "confirmed_in_person"}
          onPress={() => send.mutate("confirmed_in_person")}
        >
          {t("confirmedInPerson")}
        </Button>
      </div>
    </Panel>
  );
}

function AssignDetailer({ data }: { data: CheckInJob }) {
  const t = useTranslations("checkIn");
  const { job, customer } = data;
  const [detailer, setDetailer] = useState<string | null>(null);
  const assign = useJobChange(data, (detailerLoginId: string) =>
    dataOrThrow(
      api.POST("/api/admin/jobs/{id}/assign", { params: { path: { id: job.id } }, body: { detailerLoginId } }),
    ),
  );
  const how = job.agreedWork.approval ?? "price_down";
  return (
    <Panel title={t(`agreed.${how}`, { name: customer.name })} tone="good">
      {data.detailers.length === 0 ? (
        <p className="text-sm text-muted">{t("noDetailers")}</p>
      ) : (
        <RadioGroup value={detailer} onChange={setDetailer} className="flex flex-col gap-2">
          <Label>{t("detailer")}</Label>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {data.detailers.map((d) => (
              <Radio key={d.id} value={d.id}>
                <Radio.Content>
                  <Radio.Control>
                    <Radio.Indicator />
                  </Radio.Control>
                  <Label>{d.name}</Label>
                </Radio.Content>
              </Radio>
            ))}
          </div>
        </RadioGroup>
      )}
      {assign.isError && <ProblemAlert problem={problemInfo(assign.error)} />}
      <Button
        variant="primary"
        className="self-start"
        isDisabled={!detailer}
        isPending={assign.isPending}
        onPress={() => detailer && assign.mutate(detailer)}
      >
        {t("assign")}
      </Button>
    </Panel>
  );
}

function Panel({
  title,
  tone = "plain",
  children,
}: {
  title: string;
  tone?: "plain" | "good" | "danger";
  children: ReactNode;
}) {
  const border = tone === "good" ? "border-accent" : tone === "danger" ? "border-danger" : "border-border";
  return (
    <section
      aria-live="polite"
      className={`flex flex-col gap-3 rounded-[var(--radius)] border bg-surface p-5 ${border}`}
    >
      <h2 className="wg-display text-lg font-bold">{title}</h2>
      {children}
    </section>
  );
}

function Done({ text, good = false }: { text: string; good?: boolean }) {
  const t = useTranslations("checkIn");
  return (
    <Alert status={good ? "success" : "default"}>
      <Alert.Indicator />
      <Alert.Content className="flex flex-col items-start gap-2">
        <Alert.Title>{text}</Alert.Title>
        <Link href="/check-in" className={buttonVariants({ variant: "secondary", size: "sm" })}>
          {t("next")}
        </Link>
      </Alert.Content>
    </Alert>
  );
}
