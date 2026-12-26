"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode, RefObject } from "react";
import { Button, Checkbox, FieldError, Input, Label, TextField } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ScreenProblem } from "@/components/problem-state";
import {
  AboutCar,
  CarFeatures,
  CarGallery,
  CarSpecs,
  KeyFacts,
  MonthlyEstimate,
} from "@/components/public/car-details";
import { CarCard } from "@/components/public/car-card";
import { CallLink, DirectionsLink, WhatsAppLink } from "@/components/public/place-links";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { localName } from "@/lib/club";
import { formatPrice } from "@/lib/format";
import { listingLink, wasPriceSen } from "@/lib/public-site";
import type { PublicListing } from "@/lib/public-site";

// a quick check before sending; the server checks the number again
const MALAYSIAN_MOBILE = /^(\+?60|0)1\d{8,9}$/;

export function StatusDot({ status }: { status: PublicListing["status"] }) {
  const t = useTranslations("public.showroom.statuses");
  const dot = status === "available" ? "bg-success" : status === "reserved" ? "bg-warning" : "bg-muted";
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
  const first = car.photos[0];
  if (!first) return fallback;
  // eslint-disable-next-line @next/next/no-img-element -- a lasting path here that redirects to a short-lived link
  return <img src={first.url} alt={alt} className={`aspect-[4/3] w-full object-cover ${className}`} />;
}

type DetailsProps = { car: PublicListing; similar: PublicListing[]; now: string | null; rootOrigin: string };

export function ListingDetails({ car, similar, now, rootOrigin }: DetailsProps) {
  const t = useTranslations("public.showroom");
  const locale = useLocale();
  const price = formatPrice(car.priceSen, locale);
  const was = wasPriceSen(car, now);
  const actions = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  // a car still for sale, with a showroom to message about it
  const showroom = car.status === "sold" ? null : car.showroom;
  const message = showroom
    ? t("whatsappMessage", { company: showroom.name, car: car.title, link: listingLink(rootOrigin, car.id) })
    : "";
  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_22.5rem] lg:items-start lg:gap-x-10">
        <div className="lg:col-start-1">
          <CarGallery car={car} />
        </div>
        {/* on a laptop the price, contact and form are one card that stays in view; on a phone the form comes last */}
        <div className="contents lg:sticky lg:top-20 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:flex lg:max-h-[calc(100dvh-6rem)] lg:flex-col lg:gap-5 lg:overflow-y-auto lg:rounded-[var(--radius)] lg:border lg:border-border lg:bg-surface lg:p-5">
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <p className="wg-display text-2xl font-semibold tabular-nums">{price}</p>
              {was !== null && (
                <p className="text-sm text-muted tabular-nums">
                  <s>
                    <span className="sr-only">{t("wasPrice")} </span>
                    {formatPrice(was, locale)}
                  </s>{" "}
                  <span className="font-semibold text-success-soft-foreground">
                    {t("droppedBy", { amount: formatPrice(was - car.priceSen, locale) })}
                  </span>
                </p>
              )}
              {car.status !== "sold" && <MonthlyEstimate car={car} />}
            </div>
            {showroom && <ShowroomContact showroom={showroom} message={message} actions={actions} />}
          </div>
          {car.status !== "sold" && (
            <div className="order-2 lg:order-none">
              <EnquiryForm car={car} quiet={showroom !== null} />
            </div>
          )}
        </div>
        <div className="order-1 flex min-w-0 flex-col gap-4 lg:order-none lg:col-start-1">
          <KeyFacts car={car} />
          <CarSpecs car={car} />
          <CarFeatures car={car} />
          <AboutCar car={car} />
          <p className="text-sm text-pretty text-muted">{t("buyers")}</p>
        </div>
      </div>
      <div ref={end} aria-hidden />
      <SimilarCars car={car} cars={similar} now={now} />
      {showroom && <WhatsAppBar price={price} phone={showroom.phone} message={message} actions={actions} end={end} />}
    </>
  );
}

function SimilarCars({ car, cars, now }: { car: PublicListing; cars: PublicListing[]; now: string | null }) {
  const t = useTranslations("public.showroom");
  const id = useId();
  if (cars.length === 0) return null;
  return (
    <section aria-labelledby={id} className="mt-4 flex flex-col gap-3">
      <h2 id={id} className="text-lg font-semibold">
        {car.status === "available" ? t("similar") : t("similarStill")}
      </h2>
      <ul className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 py-1 pb-3 md:mx-0 md:grid md:grid-cols-2 md:overflow-visible md:px-0">
        {cars.map((c) => (
          <li key={c.id} className="w-[84%] shrink-0 snap-start md:w-auto">
            <CarCard car={c} now={now} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function ShowroomContact({
  showroom,
  message,
  actions,
}: {
  showroom: NonNullable<PublicListing["showroom"]>;
  message: string;
  actions: RefObject<HTMLDivElement | null>;
}) {
  const t = useTranslations("public.showroom");
  const locale = useLocale();
  return (
    <div className="flex flex-col gap-3">
      <div ref={actions} className="flex flex-wrap gap-2">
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

// on a phone, price and WhatsApp stay at the foot of the screen once the ones by the price scroll away,
// and step aside at the end of the page so the form and footer stay clear
function WhatsAppBar({
  price,
  phone,
  message,
  actions,
  end,
}: {
  price: string;
  phone: string;
  message: string;
  actions: RefObject<HTMLDivElement | null>;
  end: RefObject<HTMLDivElement | null>;
}) {
  const t = useTranslations("public.showroom");
  const [actionsAway, setActionsAway] = useState(false);
  const [atEnd, setAtEnd] = useState(false);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || !actions.current || !end.current) return;
    const away = new IntersectionObserver(([e]) => setActionsAway(!e!.isIntersecting));
    const near = new IntersectionObserver(([e]) => setAtEnd(e!.isIntersecting), { rootMargin: "0px 0px 120px 0px" });
    away.observe(actions.current);
    near.observe(end.current);
    return () => {
      away.disconnect();
      near.disconnect();
    };
  }, [actions, end]);

  if (!actionsAway || atEnd) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-20 border-t border-separator bg-surface px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgb(0_0_0/0.08)] transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none starting:translate-y-full md:hidden">
      <div className="mx-auto flex max-w-xl items-center gap-3">
        <p className="wg-display shrink-0 text-base font-semibold tabular-nums">{price}</p>
        <WhatsAppLink phone={phone} text={message} primary>
          {t("whatsappAbout")}
        </WhatsAppLink>
      </div>
    </div>
  );
}

// quiet when WhatsApp is on offer, so the page keeps one gold button
function EnquiryForm({ car, quiet }: { car: PublicListing; quiet: boolean }) {
  const t = useTranslations("public.showroom");
  const id = useId();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [testDrive, setTestDrive] = useState(false);
  const [checked, setChecked] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const phoneInput = useRef<HTMLInputElement>(null);

  const send = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/public/enquiries", {
          body: { listingId: car.id, name: name.trim(), phone: phone.trim(), wantsTestDrive: testDrive },
        }),
      ),
    onError: (error) => {
      if (problemInfo(error).slug === "invalid-phone") phoneInput.current?.focus();
    },
  });

  const nameOk = name.trim() !== "";
  const phoneOk = MALAYSIAN_MOBILE.test(phone.replace(/[\s-]/g, ""));
  const nameMissing = checked && !nameOk;
  const phoneWrong = (checked && !phoneOk) || (send.isError && problemInfo(send.error).slug === "invalid-phone");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setChecked(true);
    if (!nameOk) nameInput.current?.focus();
    else if (!phoneOk) phoneInput.current?.focus();
    else send.mutate();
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
        <Input ref={nameInput} autoComplete="name" />
        <FieldError>{t("nameMissing")}</FieldError>
      </TextField>
      <TextField value={phone} onChange={setPhone} isInvalid={phoneWrong} className="flex flex-col gap-1">
        <Label>{t("phone")}</Label>
        <Input ref={phoneInput} type="tel" inputMode="tel" autoComplete="tel" placeholder={t("phonePlaceholder")} />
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
      <Button type="submit" variant={quiet ? "secondary" : "primary"} isPending={send.isPending}>
        {t("send")}
      </Button>
    </form>
  );
}
