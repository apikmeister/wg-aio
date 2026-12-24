"use client";

import { useId, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Button, Checkbox, FieldError, Input, Label, TextField } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Fact, Facts } from "@/components/facts";
import { ScreenProblem } from "@/components/problem-state";
import { CallLink, DirectionsLink, WhatsAppLink } from "@/components/public/place-links";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { localName } from "@/lib/club";
import { formatCount, formatPrice } from "@/lib/format";
import { listingLink } from "@/lib/public-site";
import type { PublicListing } from "@/lib/public-site";

// a quick check before sending; the server checks the number again
const MALAYSIAN_MOBILE = /^(\+?60|0)1\d{8,9}$/;

export function StatusDot({ status }: { status: PublicListing["status"] }) {
  const t = useTranslations("public.showroom.statuses");
  const dot = status === "available" ? "bg-success" : status === "reserved" ? "bg-accent" : "bg-muted";
  return (
    <span className={`flex items-center gap-1.5 text-xs ${status === "sold" ? "text-muted" : "text-foreground"}`}>
      <span aria-hidden className={`size-1.5 rounded-full ${dot}`} />
      {t(status)}
    </span>
  );
}

export function CarPhoto({
  car,
  alt,
  fallback,
  className = "",
}: {
  car: PublicListing;
  alt: string;
  fallback: ReactNode;
  className?: string;
}) {
  if (!car.photo) return fallback;
  // eslint-disable-next-line @next/next/no-img-element -- a lasting path here that redirects to a short-lived link
  return <img src={car.photo.url} alt={alt} className={`aspect-[4/3] w-full object-cover ${className}`} />;
}

export function ListingDetails({ car, rootOrigin }: { car: PublicListing; rootOrigin: string }) {
  const t = useTranslations("public.showroom");
  const locale = useLocale();
  return (
    <>
      <CarPhoto
        car={car}
        alt={car.title}
        className="rounded-[var(--radius)]"
        fallback={<div aria-hidden className="aspect-[4/3] w-full rounded-[var(--radius)] bg-default" />}
      />
      <p className="wg-display text-2xl font-semibold tabular-nums">{formatPrice(car.priceSen, locale)}</p>
      {car.showroom && car.status !== "sold" && (
        <ShowroomContact car={car} showroom={car.showroom} link={listingLink(rootOrigin, car.id)} />
      )}
      <Facts>
        <Fact label={t("mileage")}>{t("km", { km: formatCount(car.mileageKm, locale) })}</Fact>
        <Fact label={t("body")}>{car.body}</Fact>
        {car.colour && <Fact label={t("colour")}>{car.colour}</Fact>}
        <Fact label={t("gearbox")}>{car.transmission}</Fact>
      </Facts>
      <p className="text-sm text-pretty text-muted">{t("buyers")}</p>
      {car.status !== "sold" && <EnquiryForm car={car} />}
    </>
  );
}

function ShowroomContact({
  car,
  showroom,
  link,
}: {
  car: PublicListing;
  showroom: NonNullable<PublicListing["showroom"]>;
  link: string;
}) {
  const t = useTranslations("public.showroom");
  const locale = useLocale();
  const message = t("whatsappMessage", { company: showroom.name, car: car.title, link });
  return (
    <div className="[.light_&]:wg-plain-accent-text flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <WhatsAppLink phone={showroom.phone} text={message} primary>
          {t("whatsappAbout")}
        </WhatsAppLink>
        <CallLink phone={showroom.phone}>{t("call")}</CallLink>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 text-sm text-pretty">
          <span className="font-semibold">{showroom.name}</span>
          <span className="block text-muted">{localName(showroom.address, locale)}</span>
        </p>
        <div className="flex">
          <DirectionsLink address={showroom.address.en} mapUrl={showroom.mapUrl}>
            {t("directions")}
          </DirectionsLink>
        </div>
      </div>
    </div>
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

  const nameOk = name.trim() !== "";
  const phoneOk = MALAYSIAN_MOBILE.test(phone.replace(/[\s-]/g, ""));
  const nameMissing = checked && !nameOk;
  const phoneWrong = (checked && !phoneOk) || (send.isError && problemInfo(send.error).slug === "invalid-phone");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setChecked(true);
    if (nameOk && phoneOk) send.mutate();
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
