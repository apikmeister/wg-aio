"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { Button, Description, FieldError, Input, Label, Radio, RadioGroup, TextField } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { SIZE_CLASSES } from "@wg/contract/client";
import { BottomBar, choiceCard } from "@/components/club/parts";
import { HeldNotice } from "@/components/club/vehicle-detail";
import { ProblemAlert, isRetryable } from "@/components/problem-state";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { GARAGE_KEY } from "@/lib/club";

type SizeClass = (typeof SIZE_CLASSES)[number];
const FIELDS = ["plate", "make", "model", "colour", "sizeClass"] as const;
type Field = (typeof FIELDS)[number];

// the fields a validation problem from the server names
function fieldsIn(error: unknown): Field[] {
  const raw = (error as { errors?: unknown } | null)?.errors;
  const paths = Array.isArray(raw) ? raw.map((e) => (e as { path?: unknown } | null)?.path) : [];
  return FIELDS.filter((f) => paths.includes(f));
}

export function AddVehicle() {
  const t = useTranslations("club.addVehicle");
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      <AddVehicleForm />
    </>
  );
}

function AddVehicleForm() {
  const t = useTranslations("club.addVehicle");
  const tSizes = useTranslations("club.sizes");
  const router = useRouter();
  const queryClient = useQueryClient();
  const [plate, setPlate] = useState("");
  const [make, setMake] = useState("");
  const [model, setModel] = useState("");
  const [colour, setColour] = useState("");
  const [size, setSize] = useState<SizeClass | null>(null);

  const add = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/club/vehicles", {
          // the server checks every field; a missing Size Class comes back as its error
          body: {
            plate,
            make,
            model,
            ...(colour.trim() ? { colour } : {}),
            sizeClass: size as SizeClass,
          },
        }),
      ),
    onSuccess: (added) => {
      void queryClient.invalidateQueries({ queryKey: GARAGE_KEY });
      void queryClient.invalidateQueries({ queryKey: ["club", "home"] });
      if (added.ownership === "owned") router.push(`/garage/${added.id}`);
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    add.mutate();
  };

  if (add.data?.ownership === "held") {
    const startOver = () => {
      setPlate("");
      setMake("");
      setModel("");
      setColour("");
      setSize(null);
      add.reset();
    };
    return (
      <div className="flex flex-col items-start gap-3">
        <p className="wg-display text-xl font-bold tracking-wide">{add.data.plate}</p>
        <HeldNotice plate={add.data.plate} />
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/garage" className={buttonVariants({ variant: "primary", size: "sm" })}>
            {t("toGarage")}
          </Link>
          <Button variant="secondary" size="sm" onPress={startOver}>
            {t("addAnother")}
          </Button>
        </div>
      </div>
    );
  }

  const problem = add.isError ? problemInfo(add.error) : null;
  const invalid = add.isError ? fieldsIn(add.error) : [];
  const errorFor = (field: Field) => (invalid.includes(field) ? t(`fieldErrors.${field}`) : undefined);
  const ownText = problem && t.has(`problems.${problem.slug}` as "problems.already-in-garage");
  const showAlert = problem && !(problem.slug === "validation" && invalid.length > 0);

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      <TextField value={plate} onChange={setPlate} isInvalid={!!errorFor("plate")} className="flex flex-col gap-1">
        <Label>{t("plate")}</Label>
        <Input autoComplete="off" autoCapitalize="characters" placeholder={t("platePlaceholder")} />
        <Description>{t("plateHint")}</Description>
        <FieldError>{errorFor("plate")}</FieldError>
      </TextField>
      <div className="grid gap-5 sm:grid-cols-2">
        <TextField value={make} onChange={setMake} isInvalid={!!errorFor("make")} className="flex flex-col gap-1">
          <Label>{t("make")}</Label>
          <Input autoComplete="off" placeholder={t("makePlaceholder")} />
          <FieldError>{errorFor("make")}</FieldError>
        </TextField>
        <TextField value={model} onChange={setModel} isInvalid={!!errorFor("model")} className="flex flex-col gap-1">
          <Label>{t("model")}</Label>
          <Input autoComplete="off" placeholder={t("modelPlaceholder")} />
          <FieldError>{errorFor("model")}</FieldError>
        </TextField>
      </div>
      <TextField value={colour} onChange={setColour} isInvalid={!!errorFor("colour")} className="flex flex-col gap-1">
        <Label>{t("colour")}</Label>
        <Input autoComplete="off" />
        <FieldError>{errorFor("colour")}</FieldError>
      </TextField>

      <RadioGroup
        value={size}
        onChange={(v) => setSize(v as SizeClass)}
        isInvalid={!!errorFor("sizeClass")}
        className="flex flex-col gap-2"
      >
        <Label>{t("size")}</Label>
        <Description>{t("sizeHint")}</Description>
        <div className="grid grid-cols-2 gap-2">
          {SIZE_CLASSES.map((s) => (
            <Radio key={s} value={s} className={choiceCard}>
              <Radio.Content>
                <Radio.Control>
                  <Radio.Indicator />
                </Radio.Control>
                <Label className="font-semibold">{tSizes(s)}</Label>
              </Radio.Content>
              <Description className="ps-7">{t(`sizeExamples.${s}`)}</Description>
            </Radio>
          ))}
        </div>
        <FieldError>{errorFor("sizeClass")}</FieldError>
      </RadioGroup>

      {showAlert && (
        <ProblemAlert
          problem={problem}
          text={ownText ? t(`problems.${problem.slug}` as "problems.already-in-garage") : undefined}
          onRetry={isRetryable(problem) ? () => add.mutate() : undefined}
        />
      )}

      <BottomBar>
        <Button type="submit" variant="primary" fullWidth size="lg" isPending={add.isPending}>
          {t("save")}
        </Button>
      </BottomBar>
    </form>
  );
}
