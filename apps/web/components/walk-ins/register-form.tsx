"use client";

import { useState } from "react";
import type { FormEvent, ReactNode } from "react";
import Link from "next/link";
import {
  Alert,
  Button,
  Checkbox,
  CheckboxGroup,
  Chip,
  Description,
  Input,
  Label,
  Radio,
  RadioGroup,
  TextField,
} from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { paths } from "@wg/contract/client";
import { useLocale, useTranslations } from "next-intl";
import { useDuration } from "@/components/board/sheet-actions";
import { ProblemAlert } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import type { SizeClass } from "@/components/walk-ins/walk-in-screen";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import type { Board } from "@/lib/board";
import { localName } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatRm } from "@/lib/format";
import { toIdentifier } from "@/lib/phone";

type Options = paths["/api/admin/walk-ins/options"]["get"]["responses"][200]["content"]["application/json"];
type Registered = paths["/api/admin/walk-ins"]["post"]["responses"][201]["content"]["application/json"];
type Language = "en" | "ms" | "zh-CN";
type Placement = "bay" | "queue";

const SIZES: SizeClass[] = ["S", "M", "L", "XL"];
const LANGUAGES: Language[] = ["en", "ms", "zh-CN"];

const EMPTY = {
  phone: "",
  name: "",
  language: "en" as Language,
  plate: "",
  make: "",
  model: "",
  mileage: "",
  serviceIds: [] as string[],
  terms: false,
  placement: null as Placement | null,
  bayId: null as string | null,
};

type Props = {
  branchId: string;
  options: Options;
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

// Front Desk types in the car at the counter; the server places it and says where
export function RegisterForm({ branchId, options, board, sizeClass, onSizeClass }: Props) {
  const t = useTranslations("walkIns");
  const tBoard = useTranslations("board");
  const tLanguage = useTranslations("language");
  const locale = useLocale();
  const duration = useDuration();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(EMPTY);
  const [done, setDone] = useState<Registered | null>(null);
  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));
  // a Size Class change keeps the Services this Branch still offers
  const offered = form.serviceIds.filter((id) => options.services.some((s) => s.id === id));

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
            serviceIds: offered,
            mileageKm: Number(form.mileage),
            placement: form.placement === "bay" ? { to: "bay", bayId: form.bayId! } : { to: "queue" },
            // with no Booking Terms published yet the server doesn't look at this
            termsAcceptedVersion: options.termsVersion ?? 1,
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

  const bays = board.bays.filter((b) => b.active);
  const ready =
    /\d{7,}/.test(form.phone.replace(/\D/g, "")) &&
    form.plate.trim().length >= 2 &&
    /^\d{1,7}$/.test(form.mileage.trim()) &&
    offered.length > 0 &&
    (options.termsVersion === null || form.terms) &&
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
          onChange={(language) => set({ language: language as Language })}
          className="flex flex-col gap-2"
        >
          <Label>{t("language")}</Label>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {LANGUAGES.map((l) => (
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
            {SIZES.map((s) => (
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
          <CheckboxGroup
            aria-label={t("services")}
            value={offered}
            onChange={(serviceIds) => set({ serviceIds })}
            className="grid gap-2 sm:grid-cols-2"
          >
            {options.services.map((s) => (
              <Checkbox
                key={s.id}
                value={s.id}
                className="w-full rounded-[var(--radius)] border border-border bg-background p-3 data-[selected=true]:border-accent"
              >
                <div className="flex w-full items-start justify-between gap-3">
                  <Checkbox.Content>
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    <Label className="font-semibold break-words">{localName(s.name, locale)}</Label>
                  </Checkbox.Content>
                  <span className="wg-display shrink-0 font-semibold tabular-nums">{formatRm(s.priceSen, locale)}</span>
                </div>
                <Description className="flex flex-wrap items-center gap-2 ps-7">
                  {duration(s.durationMin)} · {tBoard(`bayType.${s.bayType}`)}
                  {s.isAddOn && (
                    <Chip size="sm" variant="soft">
                      {t("addOn")}
                    </Chip>
                  )}
                </Description>
              </Checkbox>
            ))}
          </CheckboxGroup>
        )}
        {options.termsVersion !== null && (
          <Checkbox isSelected={form.terms} onChange={(terms) => set({ terms })}>
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              <Label>{t("terms", { version: options.termsVersion })}</Label>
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
          <RadioGroup value={form.bayId} onChange={(bayId) => set({ bayId })} className="flex flex-col gap-2 ps-7">
            <Label>{t("bay")}</Label>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {bays.map((b) => (
                <Radio key={b.id} value={b.id}>
                  <Radio.Content>
                    <Radio.Control>
                      <Radio.Indicator />
                    </Radio.Control>
                    <Label>{tBoard("bayName", { code: b.code, type: tBoard(`bayType.${b.type}`) })}</Label>
                  </Radio.Content>
                </Radio>
              ))}
            </div>
            <Description>{t("bayHint")}</Description>
          </RadioGroup>
        )}
      </Part>

      {problem?.slug === "no-bay-before-closing" ? (
        <div role="alert">
          <Alert status="warning">
            <Alert.Indicator />
            <Alert.Content className="flex flex-col items-start gap-2">
              <Alert.Title>{t("noBayBeforeClosing")}</Alert.Title>
              <Alert.Description>{t("noBayBeforeClosingBody")}</Alert.Description>
              <Link href="/bookings/new" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                {t("offerBooking")}
              </Link>
            </Alert.Content>
          </Alert>
        </div>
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
