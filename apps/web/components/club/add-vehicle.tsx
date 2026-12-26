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
import { BottomBar, HeldNotice, choiceCard, firstMissing } from "@/components/club/parts";
import { ProblemAlert, isRetryable } from "@/components/problem-state";
import { api, dataOrThrow, problemFields, problemInfo } from "@/lib/api/browser";
import { GARAGE_KEY, HOME_KEY } from "@/lib/club";
import { SIZE_GUIDE } from "@/lib/size-guide";

type SizeClass = (typeof SIZE_CLASSES)[number];
const FIELDS = ["plate", "make", "model", "colour", "sizeClass"] as const;
type Field = (typeof FIELDS)[number];

// refusals this form words itself; anything else gets the shared wording
const OWN_PROBLEMS = ["already-in-garage", "vehicle-not-addable"] as const;
type OwnProblem = (typeof OWN_PROBLEMS)[number];
const ownProblem = (slug: string) => OWN_PROBLEMS.find((p): p is OwnProblem => p === slug);
const sizeClassOf = (value: unknown) => SIZE_CLASSES.find((s) => s === value) ?? null;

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
    mutationFn: (sizeClass: SizeClass) =>
      dataOrThrow(
        api.POST("/api/club/vehicles", {
          body: { plate, make, model, ...(colour.trim() ? { colour } : {}), sizeClass },
        }),
      ),
    onSuccess: (added) => {
      void queryClient.invalidateQueries({ queryKey: GARAGE_KEY });
      void queryClient.invalidateQueries({ queryKey: HOME_KEY });
      if (added.ownership === "owned") router.push(`/garage/${added.id}`);
    },
  });

  const send = () => {
    if (size) add.mutate(size);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    send();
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
  const invalid = add.isError ? problemFields(add.error, FIELDS) : [];
  const errorFor = (field: Field) => (invalid.includes(field) ? t(`fieldErrors.${field}`) : undefined);
  const own = problem ? ownProblem(problem.slug) : undefined;
  const showAlert = problem && !(problem.slug === "validation" && invalid.length > 0);
  const next = firstMissing([
    [!plate.trim(), t("next.plate")],
    [!make.trim(), t("next.make")],
    [!model.trim(), t("next.model")],
    [!size, t("next.size")],
  ]);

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
        onChange={(v) => setSize(sizeClassOf(v))}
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
              <Description className="ps-7">{SIZE_GUIDE[s].slice(0, 3).join(", ")}</Description>
            </Radio>
          ))}
        </div>
        <FieldError>{errorFor("sizeClass")}</FieldError>
      </RadioGroup>

      {showAlert && (
        <ProblemAlert
          problem={problem}
          text={own ? t(`problems.${own}`) : undefined}
          onRetry={isRetryable(problem) ? send : undefined}
        />
      )}

      <BottomBar label={t("finish")} next={next}>
        <Button
          type="submit"
          variant="primary"
          fullWidth
          size="lg"
          isDisabled={next !== null}
          isPending={add.isPending}
        >
          {t("save")}
        </Button>
      </BottomBar>
    </form>
  );
}
