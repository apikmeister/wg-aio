"use client";

import { useId, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  Button,
  Checkbox,
  Drawer,
  FieldError,
  Input,
  Label,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
} from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Fact, Facts } from "@/components/facts";
import { ProblemState, ScreenProblem } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { formatCount, formatPrice } from "@/lib/format";
import type { Loaded, PublicListing, PublicListings } from "@/lib/public-site";

type Filter = PublicListing["status"] | "all";
const FILTERS: Filter[] = ["available", "reserved", "sold", "all"];
const FIRST = 3;

// a quick check before sending; the server checks the number again
const MALAYSIAN_MOBILE = /^(\+?60|0)1\d{8,9}$/;

// the Showroom band, dark in both modes
export function Showroom({ listings }: { listings: Loaded<PublicListings> }) {
  const t = useTranslations("public.showroom");
  const router = useRouter();
  const id = useId();
  const [filter, setFilter] = useState<Filter>("available");
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<PublicListing | null>(null);

  let body: ReactNode;
  if (listings.data === undefined) {
    body = <ProblemState error={listings.problem} onRetry={() => router.refresh()} />;
  } else {
    const matching = listings.data.listings.filter((l) => filter === "all" || l.status === filter);
    const shown = all ? matching : matching.slice(0, FIRST);
    body =
      matching.length === 0 ? (
        <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />
      ) : (
        <>
          <ul aria-label={t("cars")} className="grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((car) => (
              <li key={car.id}>
                <CarCard car={car} onOpen={() => setOpen(car)} />
              </li>
            ))}
          </ul>
          {matching.length > FIRST && (
            <Button variant="outline" className="self-start" onPress={() => setAll((a) => !a)}>
              {all ? t("showFewer") : t("showAll", { count: matching.length })}
            </Button>
          )}
        </>
      );
  }

  return (
    <section
      id="showroom"
      aria-labelledby={id}
      className="dark wg-dark scroll-mt-16 border-t border-white/10 bg-[#151517] text-foreground"
    >
      <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-16 md:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 id={id} className="wg-display text-3xl font-semibold">
              {t("title")}
            </h2>
            <p className="mt-2 text-sm text-muted">{t("who")}</p>
          </div>
          <ToggleButtonGroup
            aria-label={t("status")}
            selectionMode="single"
            disallowEmptySelection
            size="sm"
            selectedKeys={[filter]}
            onSelectionChange={(keys) => {
              const [picked] = keys;
              if (FILTERS.includes(picked as Filter)) {
                setFilter(picked as Filter);
                setAll(false);
              }
            }}
          >
            {FILTERS.map((f) => (
              <ToggleButton key={f} id={f}>
                {t(`statuses.${f}`)}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        </div>
        {body}
      </div>
      {open && <CarDrawer car={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

function StatusDot({ status }: { status: PublicListing["status"] }) {
  const t = useTranslations("public.showroom.statuses");
  const dot = status === "available" ? "bg-success" : status === "reserved" ? "bg-accent" : "bg-muted";
  return (
    <span className={`flex items-center gap-1.5 text-xs ${status === "sold" ? "text-muted" : "text-foreground"}`}>
      <span aria-hidden className={`size-1.5 rounded-full ${dot}`} />
      {t(status)}
    </span>
  );
}

function CarPhoto({ car, alt }: { car: PublicListing; alt: string }) {
  return car.photo ? (
    // eslint-disable-next-line @next/next/no-img-element -- a lasting path here that redirects to a short-lived link
    <img src={car.photo.url} alt={alt} className="aspect-[4/3] w-full rounded-[var(--radius)] object-cover" />
  ) : (
    <div aria-hidden className="aspect-[4/3] w-full rounded-[var(--radius)] bg-white/[0.05]" />
  );
}

function CarCard({ car, onOpen }: { car: PublicListing; onOpen: () => void }) {
  const t = useTranslations("public.showroom");
  const locale = useLocale();
  return (
    <button type="button" onClick={onOpen} className="group flex w-full flex-col text-left">
      <CarPhoto car={car} alt="" />
      <span className="mt-3 flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block font-medium">{car.title}</span>
          <span className="block text-sm text-muted">{t("km", { km: formatCount(car.mileageKm, locale) })}</span>
        </span>
        <StatusDot status={car.status} />
      </span>
      <span
        className={`wg-display mt-2 text-xl font-semibold tabular-nums ${car.status === "sold" ? "text-muted" : ""}`}
      >
        {formatPrice(car.priceSen, locale)}
      </span>
    </button>
  );
}

function CarDrawer({ car, onClose }: { car: PublicListing; onClose: () => void }) {
  const t = useTranslations("public.showroom");
  const locale = useLocale();
  return (
    <Drawer.Backdrop isOpen onOpenChange={(isOpen) => !isOpen && onClose()}>
      <Drawer.Content placement="right">
        <Drawer.Dialog className="w-full sm:max-w-md">
          <Drawer.CloseTrigger aria-label={t("close")} />
          <Drawer.Header className="flex flex-col items-start gap-2">
            <StatusDot status={car.status} />
            <Drawer.Heading className="wg-display text-2xl font-semibold text-balance">{car.title}</Drawer.Heading>
          </Drawer.Header>
          <Drawer.Body className="flex flex-col gap-4 pb-6">
            <CarPhoto car={car} alt={car.title} />
            <p className="wg-display text-2xl font-semibold tabular-nums">{formatPrice(car.priceSen, locale)}</p>
            <Facts>
              <Fact label={t("mileage")}>{t("km", { km: formatCount(car.mileageKm, locale) })}</Fact>
              <Fact label={t("body")}>{car.body}</Fact>
              {car.colour && <Fact label={t("colour")}>{car.colour}</Fact>}
              <Fact label={t("gearbox")}>{car.transmission}</Fact>
            </Facts>
            <p className="text-sm text-pretty text-muted">{t("buyers")}</p>
            {car.status !== "sold" && <EnquiryForm car={car} />}
          </Drawer.Body>
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
}

function EnquiryForm({ car }: { car: PublicListing }) {
  const t = useTranslations("public.showroom");
  const id = useId();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [testDrive, setTestDrive] = useState(false);
  const [checked, setChecked] = useState(false);

  const send = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/public/enquiries", {
          body: { listingId: car.id, name: name.trim(), phone: phone.trim(), wantsTestDrive: testDrive },
        }),
      ),
  });

  const nameMissing = checked && !name.trim();
  const phoneWrong =
    (checked && !MALAYSIAN_MOBILE.test(phone.replace(/[\s-]/g, ""))) ||
    (send.isError && problemInfo(send.error).slug === "invalid-phone");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setChecked(true);
    if (!name.trim() || !MALAYSIAN_MOBILE.test(phone.replace(/[\s-]/g, ""))) return;
    send.mutate();
  };

  if (send.isSuccess) {
    return (
      <p role="status" className="rounded-[var(--radius)] bg-default p-4 text-sm">
        {t("thanks", { name: send.data.name })}
      </p>
    );
  }

  return (
    <form aria-labelledby={id} noValidate onSubmit={submit} className="mt-2 flex flex-col gap-4">
      <p id={id} className="text-sm font-semibold">
        {t("ask")}
      </p>
      <TextField value={name} onChange={setName} isInvalid={nameMissing} className="flex flex-col gap-1">
        <Label>{t("name")}</Label>
        <Input autoComplete="name" />
        <FieldError>{t("nameMissing")}</FieldError>
      </TextField>
      <TextField value={phone} onChange={setPhone} isInvalid={phoneWrong} className="flex flex-col gap-1">
        <Label>{t("phone")}</Label>
        <Input type="tel" inputMode="tel" autoComplete="tel" placeholder="011-0000 0000" />
        <FieldError>{t("phoneMissing")}</FieldError>
      </TextField>
      <Checkbox isSelected={testDrive} onChange={setTestDrive}>
        <Checkbox.Content>
          <Checkbox.Control>
            <Checkbox.Indicator />
          </Checkbox.Control>
          <Label>{t("testDrive")}</Label>
        </Checkbox.Content>
      </Checkbox>
      {send.isError && problemInfo(send.error).slug !== "invalid-phone" && (
        <ScreenProblem error={send.error} messages="public.showroom" onRetry={() => send.mutate()} />
      )}
      <Button type="submit" variant="primary" isPending={send.isPending}>
        {t("send")}
      </Button>
    </form>
  );
}
