"use client";

import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import Link from "next/link";
import { Alert, Button, Checkbox, Description, Input, Label, Radio, RadioGroup, TextField } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { SIZE_CLASSES } from "@wg/contract/client";
import type { paths } from "@wg/contract/client";
import { useLocale, useTranslations } from "next-intl";
import { BayRadios } from "@/components/board/bay-radios";
import { ServicePicker } from "@/components/club/booking/pickers";
import { ProblemAlert } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import type { Board } from "@/lib/board";
import { formatMyt } from "@/lib/demo-time";
import { toIdentifier } from "@/lib/phone";
import { LOCALES } from "@/lib/prefs";
import type { Locale } from "@/lib/prefs";

type Options = paths["/api/admin/walk-ins/options"]["get"]["responses"][200]["content"]["application/json"];
type Registered = paths["/api/admin/walk-ins"]["post"]["responses"][201]["content"]["application/json"];
export type SizeClass = (typeof SIZE_CLASSES)[number];
type Placement = "bay" | "queue";

const EMPTY = {
  phone: "",
  name: "",
  language: "en" as Locale,
  plate: "",
  make: "",
  model: "",
  mileage: "",
  serviceCodes: [] as string[],
  terms: false,
  placement: null as Placement | null,
  bayId: null as string | null,
};

type Props = {
  branchId: string;
  options: Options;
  // still the previous Size Class's prices while the new ones load
  loading: boolean;
  board: Board;
  sizeClass: SizeClass;
  onSizeClass: (size: SizeClass) => void;
};

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="wg-display mb-1 text-lg font-semibold">{title}</legend>
      {children}
    </fieldset>
  );
}

export function RegisterForm({ branchId, options, loading, board, sizeClass, onSizeClass }: Props) {
  const t = useTranslations("walkIns");
  const tLanguage = useTranslations("language");
  const queryClient = useQueryClient();
  const [form, setForm] = useState(EMPTY);
  const [done, setDone] = useState<Registered | null>(null);
  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));
  // a Size Class change keeps the Services this Branch still offers
  const picked = options.services.filter((s) => form.serviceCodes.includes(s.code));
  const { termsVersion } = options;

  const register = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/admin/walk-ins", {
          body: {
            branchId,
            phone: toIdentifier(form.phone),
            ...(form.name.trim() ? { name: form.name.trim() } : {}),
            messageLanguage: form.language,
            vehicle: {
              plate: form.plate.trim(),
              ...(form.make.trim() ? { make: form.make.trim() } : {}),
              ...(form.model.trim() ? { model: form.model.trim() } : {}),
              sizeClass,
            },
            serviceIds: picked.map((s) => s.id),
            mileageKm: Number(form.mileage),
            placement: form.placement === "bay" ? { to: "bay", bayId: form.bayId! } : { to: "queue" },
            termsAcceptedVersion: termsVersion!,
          },
        }),
      ),
    onSuccess: setDone,
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["board"] }),
  });

  if (done) {
    return (
      <Registered
        walkIn={done}
        onAnother={() => {
          setDone(null);
          setForm(EMPTY);
          register.reset();
        }}
      />
    );
  }

  const ready =
    !loading &&
    termsVersion !== null &&
    form.terms &&
    /\d{7,}/.test(form.phone.replace(/\D/g, "")) &&
    form.plate.trim().length >= 2 &&
    /^\d{1,7}$/.test(form.mileage.trim()) &&
    picked.length > 0 &&
    (form.placement === "queue" || (form.placement === "bay" && !!form.bayId));

  const problem = register.isError ? problemInfo(register.error) : null;

  return (
    <form
      aria-label={t("formLabel")}
      className="flex min-w-0 flex-col gap-6 rounded-[var(--radius)] border border-border bg-surface p-4 sm:p-5"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (ready) register.mutate();
      }}
    >
      <Part title={t("customer")}>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField value={form.phone} onChange={(phone) => set({ phone })}>
            <Label>{t("phone")}</Label>
            <Input variant="secondary" inputMode="tel" autoComplete="off" placeholder={t("phonePlaceholder")} />
          </TextField>
          <TextField value={form.name} onChange={(name) => set({ name })} maxLength={100}>
            <Label>{t("name")}</Label>
            <Input variant="secondary" autoComplete="off" />
            <Description>{t("nameHint")}</Description>
          </TextField>
        </div>
        <RadioGroup
          value={form.language}
          onChange={(language) => set({ language: language as Locale })}
          className="flex flex-col gap-2"
        >
          <Label>{t("language")}</Label>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {LOCALES.map((l) => (
              <Radio key={l} value={l}>
                <Radio.Content>
                  <Radio.Control>
                    <Radio.Indicator />
                  </Radio.Control>
                  <Label>{tLanguage(l)}</Label>
                </Radio.Content>
              </Radio>
            ))}
          </div>
          <Description>{t("languageHint")}</Description>
        </RadioGroup>
      </Part>

      <Part title={t("vehicle")}>
        <div className="grid gap-3 sm:grid-cols-3">
          <TextField value={form.plate} onChange={(plate) => set({ plate })} maxLength={20}>
            <Label>{t("plate")}</Label>
            <Input variant="secondary" autoComplete="off" className="uppercase" />
          </TextField>
          <TextField value={form.make} onChange={(make) => set({ make })} maxLength={40}>
            <Label>{t("make")}</Label>
            <Input variant="secondary" autoComplete="off" />
          </TextField>
          <TextField value={form.model} onChange={(model) => set({ model })} maxLength={60}>
            <Label>{t("model")}</Label>
            <Input variant="secondary" autoComplete="off" />
          </TextField>
        </div>
        <RadioGroup
          value={sizeClass}
          onChange={(size) => onSizeClass(size as SizeClass)}
          orientation="horizontal"
          className="flex flex-col gap-2"
        >
          <Label>{t("sizeClass")}</Label>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {SIZE_CLASSES.map((s) => (
              <Radio key={s} value={s}>
                <Radio.Content>
                  <Radio.Control>
                    <Radio.Indicator />
                  </Radio.Control>
                  <Label>{t(`sizes.${s}`)}</Label>
                </Radio.Content>
              </Radio>
            ))}
          </div>
        </RadioGroup>
        <TextField
          value={form.mileage}
          onChange={(mileage) => set({ mileage })}
          isInvalid={form.mileage !== "" && !/^\d{1,7}$/.test(form.mileage.trim())}
          className="max-w-56"
        >
          <Label>{t("mileage")}</Label>
          <Input variant="secondary" inputMode="numeric" autoComplete="off" className="tabular-nums" />
          <Description>{t("mileageHint")}</Description>
        </TextField>
      </Part>

      <Part title={t("services")}>
        {options.services.length === 0 ? (
          <EmptyState title={t("noServices")} body={t("noServicesBody")} />
        ) : (
          <ServicePicker
            services={options.services}
            value={picked.map((s) => s.code)}
            onChange={(serviceCodes) => set({ serviceCodes })}
          />
        )}
        {termsVersion === null ? (
          <p className="text-sm text-muted">{t("noTerms")}</p>
        ) : (
          <Checkbox isSelected={form.terms} onChange={(terms) => set({ terms })}>
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              <Label>{t("terms", { version: termsVersion })}</Label>
            </Checkbox.Content>
          </Checkbox>
        )}
      </Part>

      <Part title={t("placement")}>
        <RadioGroup
          aria-label={t("placement")}
          value={form.placement}
          onChange={(placement) => set({ placement: placement as Placement })}
          className="flex flex-col gap-2"
        >
          {(["bay", "queue"] as const).map((p) => (
            <Radio key={p} value={p}>
              <Radio.Content>
                <Radio.Control>
                  <Radio.Indicator />
                </Radio.Control>
                <Label>{t(p === "bay" ? "toBay" : "toQueue")}</Label>
              </Radio.Content>
            </Radio>
          ))}
        </RadioGroup>
        {form.placement === "bay" && (
          <BayRadios
            bays={board.bays}
            label={t("bay")}
            hint={t("bayHint")}
            value={form.bayId}
            onChange={(bayId) => set({ bayId })}
            className="ps-7"
          />
        )}
      </Part>

      {problem?.slug === "no-bay-before-closing" ? (
        <Alert status="warning" role="alert">
          <Alert.Indicator />
          <Alert.Content className="flex flex-col items-start gap-2">
            <Alert.Title>{t("noBayBeforeClosing")}</Alert.Title>
            <Alert.Description>{t("noBayBeforeClosingBody")}</Alert.Description>
            <Link
              href={`/bookings/new?${new URLSearchParams({ branch: branchId, phone: toIdentifier(form.phone) })}`}
              className={buttonVariants({ variant: "secondary", size: "sm" })}
            >
              {t("bookInstead")}
            </Link>
          </Alert.Content>
        </Alert>
      ) : (
        problem && (
          <div role="alert">
            <ProblemAlert problem={problem} />
          </div>
        )
      )}

      <Button type="submit" variant="primary" className="self-start" isDisabled={!ready} isPending={register.isPending}>
        {t("register")}
      </Button>
    </form>
  );
}

function Registered({ walkIn, onAnother }: { walkIn: Registered; onAnother: () => void }) {
  const t = useTranslations("walkIns");
  const locale = useLocale();
  const time = (iso: string) => formatMyt(iso, locale, "time");
  const { job, customer } = walkIn;
  return (
    <div
      role="status"
      aria-label={t("registered")}
      className="flex min-w-0 flex-col items-start gap-3 rounded-[var(--radius)] border border-success/40 bg-success-soft p-4 text-success-soft-foreground sm:p-5"
    >
      <h2 className="wg-display text-lg font-bold">{t("registered")}</h2>
      <p>
        {job
          ? t("inBay", { code: job.code, bay: job.bayCode, time: `${time(job.start)}–${time(job.end)}` })
          : walkIn.estimatedStart
            ? t("queuedAround", { position: walkIn.position, time: time(walkIn.estimatedStart) })
            : t("queued", { position: walkIn.position })}
      </p>
      <p className="text-sm">
        {t(customer.created ? "newCustomer" : "knownCustomer", { name: customer.name || t("noName") })}
      </p>
      <Button variant="secondary" size="sm" onPress={onAnother}>
        {t("another")}
      </Button>
    </div>
  );
}
