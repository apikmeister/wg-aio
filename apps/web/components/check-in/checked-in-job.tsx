"use client";

import { useId, useState } from "react";
import { Alert, Button, Label, Radio, RadioGroup } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Fact, Facts } from "@/components/facts";
import { Panel } from "@/components/jobs/panel";
import { Stepper } from "@/components/jobs/stepper";
import { PhotoGrid } from "@/components/jobs/photo-grid";
import { PhotoUpload } from "@/components/photo-upload";
import { ProblemState, ScreenProblem } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { vehicleName } from "@/lib/club";
import { useFocusWhen } from "@/lib/focus";
import { formatCount } from "@/lib/format";
import { approvalOf, POLL_MS } from "@/lib/jobs";
import type { AdminJob, CheckInJob } from "@/lib/jobs";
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

const CHECK_IN_STEPS = ["carIn", "photos", "agreedWork", "detailer"] as const;
type CheckInStage = (typeof CHECK_IN_STEPS)[number] | "done";

const stageOf = ({ job, photos }: CheckInJob): CheckInStage => {
  if (job.step !== "checked_in") return "done";
  if (photos.length === 0) return "photos";
  return job.agreedWork.status === "agreed" ? "detailer" : "agreedWork";
};

export function CheckInSteps({ at }: { at: CheckInStage }) {
  const t = useTranslations("checkIn");
  const total = CHECK_IN_STEPS.length;
  const current = at === "done" ? total : CHECK_IN_STEPS.indexOf(at);
  return (
    <Stepper
      label={t("stepsLabel")}
      steps={CHECK_IN_STEPS.map((s) => t(`stepNames.${s}`))}
      current={current}
      stepOf={at === "done" ? null : t("stepOf", { n: current + 1, total })}
    />
  );
}

function JobPanels({ data }: { data: CheckInJob }) {
  const [dirty, setDirty] = useState(false);
  const work = data.job.agreedWork;
  const stage = stageOf(data);
  // the stage the page opened at; only finishing a card here moves focus on
  const [opened] = useState(stage);
  return (
    <>
      {data.job.step !== "cancelled" && <CheckInSteps at={stage} />}
      <JobSummary data={data} />
      <BeforePhotos data={data} current={stage === "photos"} />
      <AgreedWorkEditor
        key={`${work.version}-${work.status}`}
        data={data}
        onDirty={setDirty}
        current={stage === "agreedWork"}
      />
      <NextStep data={data} dirty={dirty} arrived={opened !== "detailer"} />
    </>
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
      <Facts>
        <Fact label={t("plate")}>{vehicle.plate ?? "—"}</Fact>
        <Fact label={t("sizeClass")}>{tSizes(job.sizeClass)}</Fact>
        <Fact label={t("mileage")}>{formatCount(job.mileageKm, locale)}</Fact>
        <Fact label={t("booking")}>{data.bookingCode ?? "—"}</Fact>
      </Facts>
      {job.damageNotes && (
        <p className="text-sm">
          <span className="text-muted">{t("damageNotes")}: </span>
          {job.damageNotes}
        </p>
      )}
    </section>
  );
}

function BeforePhotos({ data, current }: { data: CheckInJob; current: boolean }) {
  const t = useTranslations("checkIn");
  const queryClient = useQueryClient();
  const headingId = useId();
  const heading = useFocusWhen(current);
  const open = data.job.step === "checked_in";
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-5"
    >
      <h2 id={headingId} ref={heading} tabIndex={-1} className="wg-display text-lg font-bold">
        {t("beforePhotos")}
      </h2>
      {data.photos.length > 0 ? (
        <PhotoGrid photos={data.photos} alt={(n) => t("photoAlt", { n })} />
      ) : (
        <p className="text-sm text-muted">{t("noPhotos")}</p>
      )}
      {open && (
        <PhotoUpload
          ownerId={data.job.id}
          purpose="job_before"
          texts={{
            add: t("addPhotos"),
            uploading: (progress) => t("uploading", progress),
            wrongType: t("wrongType"),
            failed: t("uploadFailed"),
          }}
          onSettled={() => queryClient.invalidateQueries({ queryKey: checkInKey(data.job.id) })}
        />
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

function NextStep({ data, dirty, arrived }: { data: CheckInJob; dirty: boolean; arrived: boolean }) {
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
  const problem = <ScreenProblem messages="checkIn" error={[send, revert, cancel].find((m) => m.isError)?.error} />;

  if (job.step === "cancelled") return <Done text={t("cancelledDone")} />;
  if (job.step !== "checked_in") {
    const detailer = data.detailers.find((d) => d.id === job.assignedDetailerId)?.name ?? "";
    return <Done text={t("inProgressWith", { name: detailer })} good />;
  }

  if (work.status === "declined") {
    return (
      <Panel title={t("declined", { name: customer.name })} body={t("declinedBody")} tone="danger">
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

  if (work.status === "agreed") return <AssignDetailer data={data} arrived={arrived} />;

  const noPhoto = data.photos.length === 0;
  const blocked = noPhoto || dirty;
  return (
    <Panel
      title={work.awaitingCustomer ? t("waiting", { name: customer.name }) : t("sendTitle")}
      body={work.awaitingCustomer ? undefined : t("sendBody")}
    >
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

function AssignDetailer({ data, arrived }: { data: CheckInJob; arrived: boolean }) {
  const t = useTranslations("checkIn");
  const { job, customer } = data;
  const [detailer, setDetailer] = useState<string | null>(null);
  const assign = useJobChange(data, (detailerLoginId: string) =>
    dataOrThrow(
      api.POST("/api/admin/jobs/{id}/assign", { params: { path: { id: job.id } }, body: { detailerLoginId } }),
    ),
  );
  const tApproval = useTranslations("approval");
  const heading = useFocusWhen(true, !arrived);
  return (
    <Panel
      title={t("assignTitle")}
      body={tApproval(approvalOf(job.agreedWork), { who: "staff", name: customer.name })}
      tone="good"
      headingRef={heading}
    >
      {data.detailers.length === 0 ? (
        <p className="text-sm text-muted">{t("noDetailers")}</p>
      ) : (
        <RadioGroup value={detailer} onChange={setDetailer} className="flex flex-col gap-2">
          <Label>{t("detailer")}</Label>
          <div className="flex flex-wrap gap-x-5 gap-y-2 pointer-coarse:gap-y-0">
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
      <ScreenProblem messages="checkIn" error={assign.error} />
      {!detailer && data.detailers.length > 0 && <p className="text-sm font-medium">{t("pickDetailer")}</p>}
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

function Done({ text, good = false }: { text: string; good?: boolean }) {
  const t = useTranslations("checkIn");
  return (
    <Alert status={good ? "success" : "default"}>
      <Alert.Indicator />
      <Alert.Content className="flex flex-col items-start gap-2">
        <Alert.Title>{text}</Alert.Title>
        {/* a full page load, so the scanner gets its camera */}
        <a href="/check-in" className={buttonVariants({ variant: "secondary", size: "sm" })}>
          {t("next")}
        </a>
      </Alert.Content>
    </Alert>
  );
}
