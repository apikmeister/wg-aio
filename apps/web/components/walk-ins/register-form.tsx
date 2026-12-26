"use client";

import { useId, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import Link from "next/link";
import { Alert, Button, Checkbox, Description, Input, Label, Radio, RadioGroup, TextField } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { paths } from "@wg/contract/client";
import { useLocale, useTranslations } from "next-intl";
import { BayRadios } from "@/components/board/bay-radios";
import { useCustomerLookup } from "@/components/bookings/customer-lookup";
import type { FoundCustomer } from "@/components/bookings/customer-lookup";
import { GroupedServicePicker, VehiclePicker } from "@/components/club/booking/pickers";
import { LanguageRadios, SizeRadios } from "@/components/customer-fields";
import type { SizeClass } from "@/components/customer-fields";
import { ProblemAlert } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { StillNeeded } from "@/components/still-needed";
import { SuccessBox } from "@/components/success-box";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import type { Board } from "@/lib/board";
import { CAR_MAKES, modelsOf } from "@/lib/car-makes";
import { formatMyt } from "@/lib/demo-time";
import { formatRm } from "@/lib/format";
import { handOverPhone } from "@/lib/hand-over";
import { useDuration } from "@/lib/labels";
import { toWholeKm } from "@/lib/mileage";
import { toPhone } from "@/lib/phone";
import type { Locale } from "@/lib/prefs";

type Options = paths["/api/admin/walk-ins/options"]["get"]["responses"][200]["content"]["application/json"];
type Registered = paths["/api/admin/walk-ins"]["post"]["responses"][201]["content"]["application/json"];
type Placement = "bay" | "queue";

const MOST_KM = 9_999_999;

// the choice for a car the Customer doesn't have with us yet
const ANOTHER_CAR = "another";

const EMPTY = {
  car: null as string | null,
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
  sizeClass: SizeClass | null;
  onSizeClass: (size: SizeClass | null) => void;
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
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(EMPTY);
  const listId = useId();
  const duration = useDuration();
  const [done, setDone] = useState<Registered | null>(null);
  const set = (patch: Partial<typeof EMPTY>) => setForm((f) => ({ ...f, ...patch }));

  // one of their cars fills the Vehicle in, and its Size Class prices the Services
  const takeCar = (car: FoundCustomer["vehicles"][number]) => {
    set({ car: car.id, plate: car.plate ?? "", make: car.make ?? "", model: car.model ?? "" });
    onSizeClass(car.sizeClass);
  };
  const dropCar = (car: string | null) => {
    set({ car, plate: "", make: "", model: "" });
    onSizeClass(null);
  };
  const lookup = useCustomerLookup(branchId, ({ vehicles }) => {
    if (vehicles.length === 1) takeCar(vehicles[0]!);
  });
  // a different number forgets what the last one found
  const typePhone = (typed: string) => {
    set({ phone: typed });
    lookup.reset();
    if (form.car && form.car !== ANOTHER_CAR) dropCar(null);
  };
  const phone = toPhone(form.phone);
  const lookUp = () => {
    if (phone && lookup.isIdle) lookup.mutate(phone);
  };
  const known = lookup.data;
  const isNew = lookup.isError && problemInfo(lookup.error).slug === "not-found";
  // a Size Class change keeps the Services this Branch still offers
  const picked = sizeClass ? options.services.filter((s) => form.serviceCodes.includes(s.code)) : [];
  const mileageKm = toWholeKm(form.mileage);
  const { termsVersion } = options;

  const register = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/admin/walk-ins", {
          body: {
            branchId,
            phone: phone!,
            ...(!known && form.name.trim() ? { name: form.name.trim() } : {}),
            messageLanguage: form.language,
            vehicle: {
              plate: form.plate.trim(),
              ...(form.make.trim() ? { make: form.make.trim() } : {}),
              ...(form.model.trim() ? { model: form.model.trim() } : {}),
              sizeClass: sizeClass!,
            },
            serviceIds: picked.map((s) => s.id),
            mileageKm: mileageKm!,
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
          onSizeClass(null);
          register.reset();
          lookup.reset();
        }}
      />
    );
  }

  const missing = (
    [
      ["phone", !phone],
      ["plate", form.plate.trim().length < 2],
      ["size", !sizeClass],
      ["mileage", mileageKm === null || mileageKm > MOST_KM],
      ["service", picked.length === 0],
      ["terms", !form.terms],
      ["placement", form.placement === null],
      ["bay", form.placement === "bay" && !form.bayId],
    ] as const
  ).flatMap(([need, short]) => (short ? [t(`needs.${need}`)] : []));
  const ready = !loading && termsVersion !== null && missing.length === 0;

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
          <TextField value={form.phone} onChange={typePhone} onBlur={lookUp}>
            <Label>{t("phone")}</Label>
            <Input inputMode="tel" autoComplete="off" placeholder={t("phonePlaceholder")} />
            {known && (
              <Description className="font-medium text-foreground">
                {t("knownCustomer", { name: known.customer.name || t("noName") })}
              </Description>
            )}
            {isNew && <Description>{t("newNumber")}</Description>}
          </TextField>
          {!known && (
            <TextField value={form.name} onChange={(name) => set({ name })} maxLength={100}>
              <Label>{t("name")}</Label>
              <Input autoComplete="off" />
              <Description>{t("nameHint")}</Description>
            </TextField>
          )}
        </div>
        {!known && (
          <LanguageRadios
            label={t("language")}
            hint={t("languageHint")}
            value={form.language}
            onChange={(language) => set({ language })}
          />
        )}
      </Part>

      <Part title={t("vehicle")}>
        {known && known.vehicles.length > 0 && (
          <VehiclePicker
            label={t("theirCars")}
            vehicles={known.vehicles}
            value={form.car}
            showSize
            other={{ value: ANOTHER_CAR, label: t("anotherCar") }}
            onChange={(id) => {
              const car = known.vehicles.find((v) => v.id === id);
              if (car) takeCar(car);
              else dropCar(ANOTHER_CAR);
            }}
          />
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <TextField value={form.plate} onChange={(plate) => set({ plate })} maxLength={20}>
            <Label>{t("plate")}</Label>
            <Input autoComplete="off" className="uppercase" />
          </TextField>
          <TextField value={form.make} onChange={(make) => set({ make })} maxLength={40}>
            <Label>{t("make")}</Label>
            <Input autoComplete="off" list={`${listId}-makes`} />
          </TextField>
          <TextField value={form.model} onChange={(model) => set({ model })} maxLength={60}>
            <Label>{t("model")}</Label>
            <Input autoComplete="off" list={`${listId}-models`} />
          </TextField>
        </div>
        <datalist id={`${listId}-makes`}>
          {CAR_MAKES.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        <datalist id={`${listId}-models`}>
          {modelsOf(form.make).map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        <SizeRadios label={t("sizeClass")} value={sizeClass} onChange={onSizeClass} />
        <TextField
          value={form.mileage}
          onChange={(mileage) => set({ mileage })}
          isInvalid={form.mileage !== "" && (mileageKm === null || mileageKm > MOST_KM)}
          className="max-w-56"
        >
          <Label>{t("mileage")}</Label>
          <Input inputMode="numeric" autoComplete="off" className="tabular-nums" />
          <Description>{t("mileageHint")}</Description>
        </TextField>
      </Part>

      <Part title={t("services")}>
        {options.services.length === 0 ? (
          <EmptyState title={t("noServices")} body={t("noServicesBody")} />
        ) : !sizeClass ? (
          <p className="text-sm text-muted">{t("pickSize")}</p>
        ) : (
          <GroupedServicePicker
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
              href={`/bookings/new?${new URLSearchParams({ branch: branchId })}`}
              onClick={() => phone && handOverPhone(phone)}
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

      {!loading && picked.length > 0 && (
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-t border-separator pt-4">
          <span className="text-sm text-muted">{t("total")}</span>
          <span className="tabular-nums">
            <span className="wg-display text-lg font-bold">
              {formatRm(
                picked.reduce((sum, s) => sum + s.priceSen, 0),
                locale,
              )}
            </span>{" "}
            · {duration(picked.reduce((sum, s) => sum + s.durationMin, 0))}
          </span>
        </p>
      )}
      {!loading && termsVersion !== null && <StillNeeded list={missing} />}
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
    <SuccessBox title={t("registered")}>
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
    </SuccessBox>
  );
}
