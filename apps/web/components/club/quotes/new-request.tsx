"use client";

import { useId, useState } from "react";
import Link from "next/link";
import {
  Alert,
  Button,
  CloseButton,
  Description,
  FieldError,
  Label,
  Radio,
  RadioGroup,
  TextArea,
  TextField,
} from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { BranchPicker, VehiclePicker } from "@/components/club/booking/pickers";
import { BottomBar, Section, choiceCard, firstMissing } from "@/components/club/parts";
import { ProblemState, ScreenProblem } from "@/components/problem-state";
import { EmptyState, PageSkeleton } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { isOwned, localName } from "@/lib/club";
import type { ClubBranch, GarageVehicle } from "@/lib/club";
import { handedService, readHandoff } from "@/lib/handoff";
import { usePublicCatalogue } from "@/lib/catalogue";
import type { Handoff, SearchParams } from "@/lib/handoff";
import { isPhotoType, PHOTO_TYPES, shrinkPhoto } from "@/lib/photos";
import { QUOTATIONS_KEY } from "@/lib/quotations";
import { useQuotationNames } from "./shared";

export function NewQuotationRequest({ search = {} }: { search?: SearchParams }) {
  const t = useTranslations("club");
  const tStates = useTranslations("states");
  const { vehicles, branches } = useQuotationNames();

  const queries = [vehicles, branches];
  const failed = queries.find((q) => q.isError);
  let body;
  if (failed) {
    body = <ProblemState error={failed.error} onRetry={() => queries.forEach((q) => q.isError && void q.refetch())} />;
  } else if (!vehicles.data || !branches.data) {
    body = <PageSkeleton label={tStates("loading")} rows={4} />;
  } else if (vehicles.data.vehicles.length === 0) {
    body = <EmptyState title={t("garage.emptyTitle")} body={t("garage.emptyBody")} />;
  } else {
    body = (
      <RequestForm
        vehicles={vehicles.data.vehicles}
        branches={branches.data.branches.filter((b) => b.doesFilm)}
        serviceFromLink={handedService(search)}
        handoff={readHandoff(search)}
      />
    );
  }

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("quotations.newTitle")}</h1>
        <p className="text-sm text-muted">{t("quotations.newLead")}</p>
      </div>
      {body}
    </>
  );
}

async function uploadPhoto(requestId: string, file: File) {
  const photo = await shrinkPhoto(file);
  if (!isPhotoType(photo.type)) throw new Error("not a photo");
  const ask = await dataOrThrow(
    api.POST("/api/club/uploads", {
      body: { purpose: "quotation_request", ownerId: requestId, contentType: photo.type, bytes: photo.size },
    }),
  );
  // straight to the bucket: the policy is in the fields, and the file goes last
  const form = new FormData();
  for (const [name, value] of Object.entries(ask.fields)) form.append(name, value);
  form.append("file", photo, file.name);
  const posted = await fetch(ask.url, { method: "POST", body: form });
  if (!posted.ok) throw new Error("upload refused");
  await dataOrThrow(
    api.POST("/api/club/uploads/{uploadId}/complete", { params: { path: { uploadId: ask.uploadId } } }),
  );
}

const firstOf = <T extends { id: string }>(list: T[]) => (list.length === 1 ? list[0]!.id : null);

function RequestForm({
  vehicles,
  branches,
  serviceFromLink,
  handoff,
}: {
  vehicles: GarageVehicle[];
  branches: ClubBranch[];
  serviceFromLink: string | null;
  handoff: Handoff;
}) {
  const t = useTranslations("club.quotations");
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [vehicleId, setVehicleId] = useState(
    () => vehicles.find((v) => isOwned(v) && v.id === handoff.vehicle)?.id ?? firstOf(vehicles.filter(isOwned)),
  );
  const [branchId, setBranchId] = useState(
    () => branches.find((b) => b.id === handoff.branch)?.id ?? firstOf(branches),
  );
  const [serviceCode, setServiceCode] = useState(serviceFromLink);
  const [coverage, setCoverage] = useState("");
  const [photos, setPhotos] = useState<File[]>([]);
  const [refused, setRefused] = useState<string[]>([]);

  const catalogue = usePublicCatalogue();
  const quoted = catalogue.data?.services.filter((s) => s.pricing === "quotation") ?? [];
  const service = quoted.find((s) => s.code === serviceCode);

  const send = useMutation({
    mutationFn: async () => {
      const request = await dataOrThrow(
        api.POST("/api/club/quotation-requests", {
          body: {
            branchId: branchId!,
            vehicleId: vehicleId!,
            ...(service ? { serviceId: service.id } : {}),
            coverage: coverage.trim(),
          },
        }),
      );
      const failed: string[] = [];
      for (const file of photos) await uploadPhoto(request.id, file).catch(() => failed.push(file.name));
      return { id: request.id, failed };
    },
    onSuccess: ({ id, failed }) => {
      void queryClient.invalidateQueries({ queryKey: QUOTATIONS_KEY });
      if (failed.length === 0) router.push(`/quotes/${id}`);
    },
  });

  const addPhotos = (files: File[]) => {
    setRefused(files.filter((f) => !isPhotoType(f.type)).map((f) => f.name));
    setPhotos((had) => [...had, ...files.filter((f) => isPhotoType(f.type))]);
  };

  if (send.data && send.data.failed.length > 0) {
    return (
      <Alert status="warning">
        <Alert.Indicator />
        <Alert.Content className="flex flex-col items-start gap-2">
          <Alert.Title>{t("photosFailed", { names: send.data.failed.join(", ") })}</Alert.Title>
          <Link href={`/quotes/${send.data.id}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>
            {t("seeRequest")}
          </Link>
        </Alert.Content>
      </Alert>
    );
  }

  const next = firstMissing([
    [!vehicleId, t("next.car")],
    [!branchId, t("next.branch")],
    [!coverage.trim(), t("next.coverage")],
  ]);
  const ready = next === null && !send.isPending;

  return (
    <>
      <Section title={t("vehicle")}>
        <VehiclePicker label={t("vehicle")} vehicles={vehicles} value={vehicleId} onChange={setVehicleId} />
      </Section>

      <Section title={t("branch")}>
        <p className="text-sm text-muted">{t("filmOnly")}</p>
        <BranchPicker branches={branches} value={branchId} onChange={setBranchId} />
      </Section>

      {quoted.length > 0 && (
        <Section title={t("service")}>
          <RadioGroup
            aria-label={t("service")}
            value={service?.code ?? null}
            onChange={setServiceCode}
            className="flex flex-col gap-2"
          >
            {quoted.map((s) => (
              <Radio key={s.code} value={s.code} className={choiceCard}>
                <Radio.Content>
                  <Radio.Control>
                    <Radio.Indicator />
                  </Radio.Control>
                  <Label className="font-semibold">{localName(s.name, locale)}</Label>
                </Radio.Content>
              </Radio>
            ))}
          </RadioGroup>
        </Section>
      )}

      <TextField value={coverage} onChange={setCoverage} maxLength={500} className="flex flex-col gap-1">
        <Label className="wg-display text-lg font-semibold">{t("coverage")}</Label>
        {service && t.has(`options.${service.code}`) && (
          <div role="group" aria-label={t("fill")} className="flex flex-wrap gap-2 py-1">
            {(t.raw(`options.${service.code}`) as string[]).map((option) => (
              <Button key={option} size="sm" variant="secondary" onPress={() => setCoverage(option)}>
                {option}
              </Button>
            ))}
          </div>
        )}
        <TextArea rows={3} />
        <Description>{t("coverageHint")}</Description>
        <FieldError />
      </TextField>

      <Section title={t("photos")}>
        <PhotoPicker photos={photos} onAdd={addPhotos} onRemove={(i) => setPhotos(photos.filter((_, j) => j !== i))} />
        {refused.map((name) => (
          <p key={name} role="alert" className="text-sm text-danger">
            {t("badType", { name })}
          </p>
        ))}
      </Section>

      {send.isError && <ScreenProblem messages="club.quotations" error={send.error} />}

      <BottomBar label={t("finish")} next={next}>
        <Button
          variant="primary"
          fullWidth
          size="lg"
          isDisabled={!ready}
          isPending={send.isPending}
          onPress={() => send.mutate()}
        >
          {t("send")}
        </Button>
      </BottomBar>
    </>
  );
}

function PhotoPicker({
  photos,
  onAdd,
  onRemove,
}: {
  photos: File[];
  onAdd: (files: File[]) => void;
  onRemove: (index: number) => void;
}) {
  const t = useTranslations("club.quotations");
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      {photos.length > 0 && (
        <ul className="flex flex-col gap-1">
          {photos.map((file, i) => (
            <li
              key={`${file.name}-${i}`}
              className="flex items-center justify-between gap-2 rounded-[var(--radius)] border border-border bg-surface px-3 py-1.5 text-sm"
            >
              <span className="min-w-0 truncate">{file.name}</span>
              <CloseButton aria-label={t("removePhoto", { name: file.name })} onPress={() => onRemove(i)} />
            </li>
          ))}
        </ul>
      )}
      <div>
        <label htmlFor={id} className={`${buttonVariants({ variant: "secondary" })} cursor-pointer`}>
          {t("addPhotos")}
        </label>
        <input
          id={id}
          type="file"
          multiple
          accept={PHOTO_TYPES.join(",")}
          className="sr-only"
          onChange={(e) => {
            onAdd(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
      </div>
      <p className="text-xs text-muted">{t("photosHint")}</p>
    </div>
  );
}
