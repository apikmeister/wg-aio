"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { Alert, Button, Chip, Input, Label, RadioGroup, Slider, TextField } from "@heroui/react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { LanguageRadios, RadioOption } from "@/components/customer-fields";
import { Panel } from "@/components/jobs/panel";
import { QueryState, ScreenProblem } from "@/components/problem-state";
import { CardsSkeleton } from "@/components/states";
import { SuccessBox } from "@/components/success-box";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { localName } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatRm, rmInput, toSen } from "@/lib/format";
import { toIdentifier } from "@/lib/phone";
import type { Locale } from "@/lib/prefs";
import { CAR_SALE_METHODS, LISTINGS_KEY, isSellable, listingTitle, lookupBuyer } from "@/lib/showroom";
import type { AdminListing, CarSaleMethod, CarSaleRecorded, SalePreview, SalesCustomer } from "@/lib/showroom";

type Line = { method: CarSaleMethod; amount: string; reference: string };
const NEW_LINE: Line = { method: "bank_transfer", amount: "", reference: "" };
const MOST_LINES = 5;

export function RecordSaleScreen({ listing }: { listing?: string | undefined }) {
  const t = useTranslations("showroom.sell");
  const listings = useQuery({
    queryKey: LISTINGS_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/admin/showroom/listings")),
  });
  const [listingId, setListingId] = useState<string | null>(listing ?? null);
  const [buyer, setBuyer] = useState<SalesCustomer | null>(null);
  const [sold, setSold] = useState<CarSaleRecorded | null>(null);

  const picked = listings.data?.listings.find((l) => l.id === listingId) ?? null;
  // the server's word on the car decides; one sold meanwhile drops out
  const car = picked && isSellable(picked.status) ? picked : null;
  const gone = picked && !car ? picked : null;

  let body;
  if (!listings.data) {
    body = <QueryState query={listings} rows={4} />;
  } else if (sold && picked && buyer) {
    body = <Sold sale={sold} car={picked} buyer={buyer} />;
  } else {
    body = (
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <CarPicker listings={listings.data.listings} value={listingId} gone={gone} onChange={setListingId} />
          <BuyerFinder buyer={buyer} onBuyer={setBuyer} />
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          {car && buyer ? (
            <Checkout car={car} buyer={buyer} onSold={setSold} />
          ) : (
            <Panel title={t("summary")} body={t("summaryEmpty")} live={false} />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      {body}
    </div>
  );
}

function CarPicker({
  listings,
  value,
  gone,
  onChange,
}: {
  listings: AdminListing[];
  value: string | null;
  gone: AdminListing | null;
  onChange: (id: string) => void;
}) {
  const t = useTranslations("showroom.sell");
  const locale = useLocale();
  const forSale = listings.filter((l) => isSellable(l.status));
  return (
    <Panel title={t("car")} live={false}>
      {gone && (
        <Alert status="warning" role="alert">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{t("alreadySold", { car: listingTitle(gone) })}</Alert.Title>
          </Alert.Content>
        </Alert>
      )}
      {forSale.length === 0 && (
        <p className="text-sm text-muted">
          {t.rich("noCars", {
            link: (text) => (
              <Link href="/showroom/listings" className="font-semibold underline underline-offset-4">
                {text}
              </Link>
            ),
          })}
        </p>
      )}
      <RadioGroup aria-label={t("car")} value={value} onChange={onChange} className="flex flex-col gap-2">
        {forSale.map((l) => (
          <RadioOption key={l.id} value={l.id}>
            {listingTitle(l)} · <span className="tabular-nums">{formatRm(l.priceSen, locale)}</span>
          </RadioOption>
        ))}
      </RadioGroup>
    </Panel>
  );
}

function BuyerFinder({ buyer, onBuyer }: { buyer: SalesCustomer | null; onBuyer: (b: SalesCustomer | null) => void }) {
  const t = useTranslations("showroom.sell");
  const [phone, setPhone] = useState("");
  const [missing, setMissing] = useState<string | null>(null);
  const lookup = useMutation({
    mutationFn: lookupBuyer,
    onSuccess: (result, asked) => {
      setMissing(result.status === "found" ? null : asked);
      onBuyer(result.status === "found" ? result.customer : null);
    },
  });

  return (
    <Panel title={t("buyer")} live={false}>
      <form
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (phone.trim()) lookup.mutate(toIdentifier(phone));
        }}
      >
        <TextField value={phone} onChange={setPhone} className="flex-1">
          <Label>{t("phone")}</Label>
          <Input variant="secondary" inputMode="tel" autoComplete="off" placeholder={t("phonePlaceholder")} />
        </TextField>
        <Button type="submit" variant="secondary" isPending={lookup.isPending} isDisabled={!phone.trim()}>
          {t("find")}
        </Button>
      </form>
      <ScreenProblem messages="showroom.sell" error={lookup.error} />
      {buyer && <BuyerCard buyer={buyer} />}
      {missing && !buyer && <NewBuyer phone={missing} onAdded={() => lookup.mutate(missing)} />}
    </Panel>
  );
}

// the buyer is then looked up again, so the screen shows what the server holds
function NewBuyer({ phone, onAdded }: { phone: string; onAdded: () => void }) {
  const t = useTranslations("showroom.sell");
  const tWalkIns = useTranslations("walkIns");
  const [name, setName] = useState("");
  const [language, setLanguage] = useState<Locale>("en");
  const add = useMutation({
    mutationFn: () =>
      dataOrThrow(api.POST("/api/admin/customers", { body: { phone, name: name.trim(), messageLanguage: language } })),
    onSuccess: onAdded,
  });
  return (
    <form
      aria-label={t("newBuyer")}
      className="flex min-w-0 flex-col gap-3 rounded-[var(--radius)] border border-border bg-background p-4"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (name.trim()) add.mutate();
      }}
    >
      <h3 className="wg-display text-lg font-semibold">{t("newBuyer")}</h3>
      <p className="text-sm break-words text-muted">{t("noRecord", { phone })}</p>
      <TextField value={name} onChange={setName} maxLength={100}>
        <Label>{t("name")}</Label>
        <Input variant="secondary" autoComplete="off" />
      </TextField>
      <LanguageRadios
        label={tWalkIns("language")}
        hint={tWalkIns("languageHint")}
        value={language}
        onChange={setLanguage}
      />
      <ScreenProblem messages="showroom.sell" error={add.error} />
      <Button
        type="submit"
        variant="secondary"
        className="self-start"
        isDisabled={!name.trim()}
        isPending={add.isPending}
      >
        {t("addBuyer")}
      </Button>
    </form>
  );
}

function BuyerCard({ buyer }: { buyer: SalesCustomer }) {
  const t = useTranslations("showroom.sell");
  const locale = useLocale();
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-[var(--radius)] border border-border bg-background p-4">
      <h3 className="wg-display text-lg font-semibold break-words">{buyer.name}</h3>
      <p className="text-sm break-words text-muted">{buyer.phone}</p>
      <p className="text-sm">
        {buyer.pointsDebt ? (
          <Chip size="sm" variant="soft" color="warning">
            {t("inDebt")}
          </Chip>
        ) : (
          t("spendable", { count: formatCount(buyer.spendablePoints, locale) })
        )}
      </p>
      {buyer.carsBought.length > 0 && (
        <p className="text-sm break-words text-muted">
          {t("carsBought", { cars: buyer.carsBought.map((c) => c.title).join(", ") })}
        </p>
      )}
    </div>
  );
}

function VoucherChoice({
  buyer,
  value,
  onChange,
}: {
  buyer: SalesCustomer;
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const t = useTranslations("showroom.sell");
  const locale = useLocale();
  if (buyer.vouchers.length === 0) return null;
  return (
    <RadioGroup
      value={value ?? NO_VOUCHER}
      onChange={(v) => onChange(v === NO_VOUCHER ? null : v)}
      className="flex flex-col gap-2"
    >
      <Label>{t("voucher")}</Label>
      <RadioOption value={NO_VOUCHER}>{t("noVoucher")}</RadioOption>
      {buyer.vouchers.map((v) => (
        <RadioOption key={v.id} value={v.id}>
          {t("voucherLine", {
            name: v.name ? localName(v.name, locale) : t("voucher"),
            value: formatRm(v.valueSen, locale),
            date: formatMyt(v.expiresAt, locale, "date"),
          })}
        </RadioOption>
      ))}
    </RadioGroup>
  );
}

const NO_VOUCHER = "none";

function Checkout({
  car,
  buyer,
  onSold,
}: {
  car: AdminListing;
  buyer: SalesCustomer;
  onSold: (sale: CarSaleRecorded) => void;
}) {
  const t = useTranslations("showroom.sell");
  const locale = useLocale();
  const [lines, setLines] = useState<Line[]>([NEW_LINE]);
  const [points, setPoints] = useState(0);
  const [voucherId, setVoucherId] = useState<string | null>(null);
  const choice = { listingId: car.id, buyerCustomerId: buyer.id, points, ...(voucherId ? { voucherId } : {}) };
  const preview = useQuery({
    queryKey: ["admin", "showroom", "preview", choice],
    queryFn: () => dataOrThrow(api.POST("/api/admin/showroom/sales/preview", { body: choice })) as Promise<SalePreview>,
    placeholderData: keepPreviousData,
  });
  const typed = lines.map((l) => toSen(l.amount));
  const settled = preview.data !== undefined && !preview.isPlaceholderData && !preview.isError;
  const ready = settled && lines.every((l, i) => (typed[i] ?? 0) > 0 && l.reference.trim() !== "");

  const record = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/admin/showroom/sales", {
          body: {
            ...choice,
            payments: lines.map((l, i) => ({ method: l.method, amountSen: typed[i]!, reference: l.reference.trim() })),
          },
        }),
      ) as Promise<CarSaleRecorded>,
    onSuccess: onSold,
  });

  // a car sold by someone else meanwhile: reload the Listings so it drops out
  const queryClient = useQueryClient();
  const carGone = [preview.error, record.error].some((e) => e && problemInfo(e).slug === "listing-not-available");
  useEffect(() => {
    if (carGone) void queryClient.invalidateQueries({ queryKey: LISTINGS_KEY });
  }, [carGone, queryClient]);

  const setLine = (i: number, change: Partial<Line>) =>
    setLines(lines.map((l, j) => (j === i ? { ...l, ...change } : l)));
  const net = preview.data?.netSen;

  return (
    <>
      <Panel title={t("summary")}>
        {preview.data ? (
          <dl className="flex flex-col text-sm">
            <Row term={t("price")} value={formatRm(preview.data.priceSen, locale)} />
            {preview.data.pointsValueSen > 0 && (
              <Row term={t("pointsDiscount")} value={formatRm(-preview.data.pointsValueSen, locale)} />
            )}
            {preview.data.voucher && (
              <Row term={t("voucher")} value={formatRm(-preview.data.voucher.valueSen, locale)} />
            )}
            <Row term={t("net")} value={formatRm(preview.data.netSen, locale)} strong />
            <Row
              term={t("earns")}
              value={t("pointsCount", { count: formatCount(preview.data.pointsToEarn, locale) })}
            />
          </dl>
        ) : (
          !preview.error && <CardsSkeleton label={t("pricing")} heights={["h-32"]} />
        )}
        <ScreenProblem messages="showroom.sell" error={preview.error} onRetry={() => void preview.refetch()} />
      </Panel>

      <Panel title={t("discount")} live={false}>
        <VoucherChoice
          buyer={buyer}
          value={voucherId}
          onChange={(id) => {
            // the most Points can change with the Voucher, so start them again
            setVoucherId(id);
            setPoints(0);
          }}
        />
        {preview.data && <CarPoints buyer={buyer} preview={preview.data} points={points} onChange={setPoints} />}
      </Panel>

      <Panel title={t("payment")} live={false}>
        <form
          aria-label={t("payment")}
          className="flex flex-col gap-4"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (ready) record.mutate();
          }}
        >
          {lines.map((line, i) => (
            <fieldset key={i} className="flex min-w-0 flex-col gap-3 border-b border-separator pb-4">
              <legend className="mb-2 font-semibold">{t("paymentN", { n: i + 1 })}</legend>
              <RadioGroup
                aria-label={t("method")}
                value={line.method}
                onChange={(v) => setLine(i, { method: v as CarSaleMethod })}
                orientation="horizontal"
                className="flex flex-wrap gap-x-5 gap-y-2"
              >
                {CAR_SALE_METHODS.map((m) => (
                  <RadioOption key={m} value={m}>
                    {t(`methods.${m}`)}
                  </RadioOption>
                ))}
              </RadioGroup>
              <div className="flex flex-wrap items-end gap-3">
                <TextField value={line.amount} onChange={(amount) => setLine(i, { amount })}>
                  <Label>{t("amountRm")}</Label>
                  <Input variant="secondary" inputMode="decimal" autoComplete="off" className="max-w-44" />
                </TextField>
                {net !== undefined && settled && lines.length === 1 && line.amount.trim() === "" && (
                  <Button size="sm" variant="secondary" onPress={() => setLine(i, { amount: rmInput(net) })}>
                    {t("useNet", { amount: formatRm(net, locale) })}
                  </Button>
                )}
              </div>
              <TextField value={line.reference} onChange={(reference) => setLine(i, { reference })} maxLength={100}>
                <Label>{t("reference")}</Label>
                <Input variant="secondary" autoComplete="off" />
              </TextField>
              {lines.length > 1 && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="self-start"
                  onPress={() => setLines(lines.filter((_, j) => j !== i))}
                >
                  {t("removePayment", { n: i + 1 })}
                </Button>
              )}
            </fieldset>
          ))}
          {lines.length < MOST_LINES && (
            <Button variant="secondary" size="sm" className="self-start" onPress={() => setLines([...lines, NEW_LINE])}>
              {t("split")}
            </Button>
          )}
          <p className="text-sm text-muted">{t("mustAddUp")}</p>
          <ScreenProblem messages="showroom.sell" error={record.error} />
          <Button type="submit" variant="primary" size="lg" isDisabled={!ready} isPending={record.isPending}>
            {t("record")}
          </Button>
        </form>
      </Panel>
    </>
  );
}

// the server's own rule is checked again on preview and sale; these only shape the slider
const POINTS_STEP = 20;
const POINTS_MIN = 100;

function CarPoints({
  buyer,
  preview,
  points,
  onChange,
}: {
  buyer: SalesCustomer;
  preview: SalePreview;
  points: number;
  onChange: (points: number) => void;
}) {
  const t = useTranslations("showroom.sell");
  const locale = useLocale();
  const most = preview.maxPoints;
  const count = (n: number) => formatCount(n, locale);

  if (buyer.pointsDebt) return <p className="text-sm font-medium">{t("pointsDebt", { name: buyer.name })}</p>;
  if (most === 0) return <p className="text-sm text-muted">{t("noPoints", { name: buyer.name })}</p>;

  // below the minimum, a pull lands on whichever end it's nearer
  const snap = (value: number) => (value > 0 && value < POINTS_MIN ? (value < points ? 0 : POINTS_MIN) : value);
  return (
    <Slider
      minValue={0}
      maxValue={most}
      step={POINTS_STEP}
      value={points}
      onChange={(v) => onChange(snap(Array.isArray(v) ? (v[0] ?? 0) : v))}
      className="flex w-full flex-col gap-2"
    >
      <div className="flex items-baseline justify-between gap-3">
        <Label>{t("pointsDiscount")}</Label>
        <Slider.Output className="wg-display font-semibold tabular-nums">{count(points)}</Slider.Output>
      </div>
      <Slider.Track>
        <Slider.Fill />
        <Slider.Thumb />
      </Slider.Track>
      <p className="text-xs text-muted">
        {t("pointsHint", { most: count(most), spendable: count(preview.spendablePoints), name: buyer.name })}
      </p>
    </Slider>
  );
}

function Row({ term, value, strong = false }: { term: string; value: string; strong?: boolean }) {
  return (
    <div className="flex justify-between gap-3 border-b border-separator py-2">
      <dt className="text-muted">{term}</dt>
      <dd className={`text-end tabular-nums ${strong ? "font-semibold" : ""}`}>{value}</dd>
    </div>
  );
}

function Sold({ sale, car, buyer }: { sale: CarSaleRecorded; car: AdminListing; buyer: SalesCustomer }) {
  const t = useTranslations("showroom.sell");
  const locale = useLocale();
  return (
    <SuccessBox title={t("soldTo", { name: buyer.name })}>
      <p className="break-words">{t("soldFor", { car: listingTitle(car), amount: formatRm(sale.netSen, locale) })}</p>
      <p>
        {t("pointsPending", {
          count: formatCount(sale.pointsEarned, locale),
          date: formatMyt(sale.pointsAvailableAt, locale, "date"),
        })}
      </p>
      <p>{t("welcome", { date: formatMyt(sale.welcomeVoucher.expiresAt, locale, "date") })}</p>
    </SuccessBox>
  );
}
