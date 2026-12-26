"use client";

import { useId } from "react";
import type { ReactNode } from "react";
import {
  Checkbox,
  CheckboxGroup,
  Description,
  Disclosure,
  Label,
  Radio,
  RadioGroup,
  ToggleButton,
  ToggleButtonGroup,
} from "@heroui/react";
import { SIZE_CLASSES } from "@wg/contract/client";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { ProblemState } from "@/components/problem-state";
import { Plate } from "@/components/plate";
import { homeColumn } from "@/components/public/home-section";
import { QuotationList } from "@/components/public/quotation-list";
import { EmptyState } from "@/components/states";
import { localName } from "@/lib/club";
import { formatPrice, intlLocale } from "@/lib/format";
import type { SizeClass } from "@/lib/handoff";
import { SIZE_GUIDE } from "@/lib/size-guide";
import {
  FIXES,
  INSIDE,
  LADDER,
  extraOffered,
  listTotal,
  polishOf,
  priceOf,
  quotationServices,
  serviceName,
  stepOffered,
  totalFrom,
} from "@/lib/public-site";
import type {
  CatalogueService,
  Choice,
  Extra,
  Loaded,
  Polish,
  PublicBranch,
  PublicCatalogue,
  Step,
  TilePick,
} from "@/lib/public-site";

type Props = {
  catalogue: Loaded<PublicCatalogue>;
  size: SizeClass;
  picked: SizeClass | null;
  onSize: (size: SizeClass) => void;
  choice: Choice;
  onChoice: (choice: Choice) => void;
  onQuotation: (code: string) => void;
  branches: PublicBranch[];
  // the list of cars by size, also opened from the hero
  findCar: boolean;
  onFindCar: (open: boolean) => void;
};

// the polish by its name in the price list, so the picker and the list agree
function usePolishName(services: CatalogueService[] | undefined) {
  const t = useTranslations("public.prices");
  const locale = useLocale();
  return (polish: Polish) => serviceName(services, polish, locale) ?? t(polish === "fine_polish" ? "deep" : "light");
}

// a picked tile by the name it has on the site, with its polish when it has one
export function useTileName(services: CatalogueService[] | undefined) {
  const t = useTranslations("public.prices");
  const polishName = usePolishName(services);
  return (tile: TilePick) => {
    if (tile.kind === "extra") return t(`extras.${tile.id}`);
    if (!tile.polish) return t(`steps.${tile.id}.name`);
    if (tile.id === "polish") return polishName(tile.polish);
    return t("withSwirls", { step: t(`steps.${tile.id}.name`), swirls: polishName(tile.polish) });
  };
}

export function PriceBay(props: Props) {
  const t = useTranslations("public.prices");
  const router = useRouter();
  const { catalogue } = props;

  let body: ReactNode;
  if (catalogue.data === undefined) {
    body = <ProblemState error={catalogue.problem} onRetry={() => router.refresh()} />;
  } else if (!catalogue.data.services.some((s) => s.pricing === "size_class")) {
    body = <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />;
  } else {
    body = <Menu {...props} services={catalogue.data.services} />;
  }

  return (
    <section id="prices" aria-labelledby="prices-h" className="mt-14 bg-bay md:mt-20">
      <div className={`${homeColumn} flex flex-col py-16`}>
        <h2 id="prices-h" className="wg-display text-3xl font-semibold text-balance md:text-4xl">
          {t("title")}
        </h2>
        <p className="mt-2 mb-8 text-muted">{t("lead")}</p>
        {body}
      </div>
    </section>
  );
}

function Menu({
  services,
  size,
  picked,
  onSize,
  choice,
  onChoice,
  onQuotation,
  branches,
  findCar,
  onFindCar,
}: Props & { services: CatalogueService[] }) {
  const t = useTranslations("public.prices");
  const locale = useLocale();
  // the lowest price until a size is picked, the same as the tiles say
  const priceNow = (codes: string[]) => {
    const price = formatPrice(picked ? listTotal(services, codes, picked) : totalFrom(services, codes), locale);
    return picked ? price : t.rich("fromBig", { price, small: (word) => <span className="text-sm">{word}</span> });
  };
  const filmBranches = branches.filter((b) => b.doesFilm).map((b) => localName(b.name, locale));
  const toggleStep = (step: Step) => onChoice({ ...choice, step: choice.step === step.id ? null : step.id });
  const pickStep = (step: Step, polish = polishOf(choice, step.id)) =>
    onChoice({ ...choice, step: step.id, polish: { ...choice.polish, [step.id]: polish } });
  const setExtras = (group: readonly Extra[], ticked: string[]) =>
    onChoice({
      ...choice,
      extras: [...choice.extras.filter((e) => !group.includes(e)), ...group.filter((e) => ticked.includes(e))],
    });

  return (
    <>
      <SizeTiles picked={picked} onSize={onSize} />
      <FindCar open={findCar} onOpen={onFindCar} picked={picked} onSize={onSize} />
      {/* the prices below are always for one size, so say which */}
      <p role="status" className="mt-4 text-sm text-muted">
        {picked ? t("pricesFor", { size: t(`sizes.${picked}.name`) }) : t("showingUntilPicked")}
      </p>

      <Block title={t("outside")} hint={t("pickOne")}>
        <div className="grid gap-3 md:grid-cols-4">
          {LADDER.filter((step) => stepOffered(services, step, size)).map((step) => (
            <LadderStep
              key={step.id}
              services={services}
              step={step}
              price={priceNow(step.codes(polishOf(choice, step.id)))}
              polish={polishOf(choice, step.id)}
              chosen={choice.step === step.id}
              onToggle={() => toggleStep(step)}
              onPolish={(polish) => pickStep(step, polish)}
            />
          ))}
        </div>
      </Block>

      {(
        [
          ["inside", INSIDE],
          ["fix", FIXES],
        ] as const
      ).map(([group, codes]) => (
        <ExtrasBlock
          key={group}
          {...(group === "inside" ? { id: group } : {})}
          title={t(group)}
          codes={codes.filter((code) => extraOffered(services, code, size))}
          priceNow={priceNow}
          value={choice.extras}
          onChange={(ticked) => setExtras(codes, ticked)}
        />
      ))}

      <FilmBlock
        services={services}
        where={filmBranches.length > 0 ? new Intl.ListFormat(intlLocale(locale)).format(filmBranches) : t("filmWhere")}
        onQuotation={onQuotation}
      />
      <FullList services={services} size={size} picked={picked} />
    </>
  );
}

// a group named by its heading, unless the control inside already names itself
function Block({
  id: anchor,
  title,
  hint,
  children,
  named = true,
}: {
  id?: string;
  title: string;
  hint: string;
  children: ReactNode;
  named?: boolean;
}) {
  const id = useId();
  return (
    <div
      id={anchor}
      {...(named ? { role: "group", "aria-labelledby": id } : {})}
      className="mt-10 scroll-mt-6 md:mt-14"
    >
      <div className="mb-5 flex flex-wrap items-baseline gap-x-3">
        <h3 id={id} className="wg-display text-xl font-semibold">
          {title}
        </h3>
        <span className="text-sm text-muted">{hint}</span>
      </div>
      {children}
    </div>
  );
}

function SizeTiles({ picked, onSize }: { picked: SizeClass | null; onSize: (size: SizeClass) => void }) {
  const t = useTranslations("public.prices");
  return (
    <RadioGroup
      id="size"
      aria-label={t("size")}
      orientation="horizontal"
      value={picked}
      onChange={(value) => onSize(value as SizeClass)}
      className="grid scroll-mt-6 grid-cols-2 gap-2 md:grid-cols-4 md:gap-3"
    >
      {SIZE_CLASSES.map((s) => (
        <Radio
          key={s}
          value={s}
          onPress={() => onSize(s)}
          className="items-stretch rounded-xl border border-border transition-colors hover:bg-foreground/[0.04] data-[selected=true]:border-foreground data-[selected=true]:bg-foreground/[0.06] md:rounded-2xl"
        >
          {/* only the content takes a tap, so the padding goes in here */}
          <Radio.Content className="flex flex-1 items-center gap-3 p-3 md:p-4">
            <Plate size="lg" decorative>
              {s}
            </Plate>
            <span className="flex min-w-0 flex-col">
              <Label className="text-sm font-medium">{t(`sizes.${s}.name`)}</Label>
              <Description className="text-xs text-muted">{SIZE_GUIDE[s].slice(0, 2).join(", ")}</Description>
            </span>
          </Radio.Content>
        </Radio>
      ))}
    </RadioGroup>
  );
}

// more cars than the tiles have room for, each row picking its size
function FindCar({
  open,
  onOpen,
  picked,
  onSize,
}: {
  open: boolean;
  onOpen: (open: boolean) => void;
  picked: SizeClass | null;
  onSize: (size: SizeClass) => void;
}) {
  const t = useTranslations("public.prices");
  return (
    <div id="find-car" className="mt-2 scroll-mt-20">
      <Disclosure isExpanded={open} onExpandedChange={onOpen}>
        <Disclosure.Heading>
          <Disclosure.Trigger className="flex min-h-11 items-center gap-2 text-sm font-medium">
            {t("findCar")}
            <Disclosure.Indicator />
          </Disclosure.Trigger>
        </Disclosure.Heading>
        <Disclosure.Content>
          <Disclosure.Body className="pt-1">
            <ul className="max-w-2xl divide-y divide-border border-y border-border text-sm">
              {SIZE_CLASSES.map((s) => (
                <li key={s}>
                  <button
                    type="button"
                    aria-pressed={picked === s}
                    onClick={() => onSize(s)}
                    className="flex min-h-11 w-full items-center gap-4 py-2.5 text-left hover:bg-foreground/[0.04] aria-pressed:bg-foreground/[0.06] aria-pressed:font-medium"
                  >
                    <Plate decorative>{s}</Plate>
                    <span className="min-w-0 flex-1">
                      <span className="sr-only">{t(`sizes.${s}.name`)}: </span>
                      {SIZE_GUIDE[s].join(", ")}
                    </span>
                    {picked === s && <TickIcon className="me-2" />}
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm text-pretty text-muted">{t("findCarNote")}</p>
          </Disclosure.Body>
        </Disclosure.Content>
      </Disclosure>
    </div>
  );
}

function LadderStep({
  services,
  step,
  price,
  polish,
  chosen,
  onToggle,
  onPolish,
}: {
  services: CatalogueService[];
  step: Step;
  price: ReactNode;
  polish: Polish;
  chosen: boolean;
  onToggle: () => void;
  onPolish: (polish: Polish) => void;
}) {
  const t = useTranslations("public.prices");
  const id = useId();
  const priceId = useId();
  const name = t(`steps.${step.id}.name`);
  const polishName = usePolishName(services);
  return (
    // the whole card is the target; Choose is there for the keyboard, and is the round tick on a phone
    <div
      role="group"
      aria-labelledby={id}
      onClick={(e) => {
        if (!(e.target as Element).closest("button, [data-swirls]")) onToggle();
      }}
      className={`cursor-pointer touch-manipulation rounded-xl md:rounded-2xl border p-4 transition-colors max-md:grid max-md:grid-cols-[auto_1fr_auto] max-md:items-center max-md:gap-x-3 md:flex md:flex-col md:p-5 ${
        chosen ? "border-foreground bg-foreground/[0.06]" : "border-border hover:bg-foreground/[0.04]"
      }`}
    >
      {/* the trade name leads, the everyday one helps */}
      <div className="max-md:col-start-2">
        <h4 id={id} className="font-medium md:text-sm">
          {name}
        </h4>
        <p className="text-xs text-muted">{t(`steps.${step.id}.friendly`)}</p>
      </div>
      <p id={priceId} className="wg-display text-xl font-semibold tabular-nums md:mt-2 md:text-4xl">
        {price}
      </p>
      <div
        role="img"
        aria-label={t("shine", { level: step.shine })}
        className="mt-2 flex items-center gap-1 max-md:col-span-2 max-md:col-start-2 md:mt-4"
      >
        <span className="me-1 text-xs text-muted">{t("shineLabel")}</span>
        {[1, 2, 3, 4].map((level) => (
          <span
            key={level}
            className={`h-1.5 flex-1 rounded-full ${level <= step.shine ? "bg-foreground/80" : "bg-foreground/15"}`}
          />
        ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-sm max-md:col-span-2 max-md:col-start-2 max-md:text-muted md:my-5 md:flex-col md:gap-y-1.5">
        {(t.raw(`steps.${step.id}.ticks`) as string[]).map((tick) => (
          <li key={tick} className="flex gap-1.5 md:gap-2">
            <TickIcon className="mt-0.5 text-muted" />
            {tick}
          </li>
        ))}
      </ul>
      {step.swirls && (
        <div data-swirls className="flex cursor-default flex-col gap-2 max-md:col-span-3 max-md:mt-3 md:mb-5">
          <ToggleButtonGroup
            aria-label={t("swirls", { step: name })}
            selectionMode="single"
            disallowEmptySelection
            fullWidth
            size="sm"
            selectedKeys={[polish]}
            onSelectionChange={(keys) => {
              const [picked] = keys;
              if (picked === "basic_polish" || picked === "fine_polish") onPolish(picked);
            }}
          >
            <ToggleButton
              id="basic_polish"
              onPress={() => onPolish("basic_polish")}
              className="h-auto flex-col gap-0 py-1.5"
            >
              <span>{polishName("basic_polish")}</span>{" "}
              <span className="text-xs font-normal opacity-75">{t("light")}</span>
            </ToggleButton>
            <ToggleButton
              id="fine_polish"
              onPress={() => onPolish("fine_polish")}
              className="h-auto flex-col gap-0 py-1.5"
            >
              <span>{polishName("fine_polish")}</span>{" "}
              <span className="text-xs font-normal opacity-75">{t("deep")}</span>
            </ToggleButton>
          </ToggleButtonGroup>
          <p className="text-xs text-pretty text-muted">{t("notSure")}</p>
        </div>
      )}
      <ToggleButton
        isSelected={chosen}
        onChange={onToggle}
        aria-describedby={priceId}
        className="data-[selected=true]:bg-foreground data-[selected=true]:text-background max-md:col-start-1 max-md:row-start-1 max-md:size-6 max-md:min-h-0 max-md:min-w-0 max-md:p-0 max-md:ring-[1.5px] max-md:ring-foreground/40 max-md:ring-inset max-md:data-[selected=true]:ring-transparent md:mt-auto md:h-11"
      >
        <span className="max-md:sr-only">{chosen ? t("chosen") : t("choose")}</span>
        {chosen && <TickIcon className="md:hidden" />}
      </ToggleButton>
    </div>
  );
}

function ExtrasBlock({
  id,
  title,
  codes,
  priceNow,
  value,
  onChange,
}: {
  id?: string;
  title: string;
  codes: Extra[];
  priceNow: (codes: string[]) => ReactNode;
  value: string[];
  onChange: (picked: string[]) => void;
}) {
  const t = useTranslations("public.prices");
  if (codes.length === 0) return null;
  return (
    <Block {...(id ? { id } : {})} title={title} hint={t("addAny")} named={false}>
      <CheckboxGroup aria-label={title} value={value} onChange={onChange} className="grid gap-3 sm:grid-cols-2">
        {codes.map((code) => (
          <Checkbox
            key={code}
            value={code}
            className="w-full items-stretch rounded-xl border border-border transition-colors hover:bg-foreground/[0.04] data-[selected=true]:border-foreground data-[selected=true]:bg-foreground/[0.06] md:rounded-2xl"
          >
            <Checkbox.Content className="flex w-full items-center gap-4 px-4 py-3.5">
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              <Label className="min-w-0 flex-1 text-sm font-medium">{t(`extras.${code}`)}</Label>
              <span className="wg-display text-lg font-semibold tabular-nums">{priceNow([code])}</span>
            </Checkbox.Content>
          </Checkbox>
        ))}
      </CheckboxGroup>
      <p aria-live="polite" className="mt-3 text-sm text-muted empty:hidden">
        {value.includes("leather_cleaning") && value.includes("fabric_cleaning") && codes.includes("leather_cleaning")
          ? t("bothSeats")
          : null}
      </p>
    </Block>
  );
}

function FilmBlock({
  services,
  where,
  onQuotation,
}: {
  services: CatalogueService[];
  where: string;
  onQuotation: (code: string) => void;
}) {
  const t = useTranslations("public.prices");
  const byQuotation = quotationServices(services);
  if (byQuotation.length === 0) return null;
  return (
    <Block id="film" title={t("film")} hint={where}>
      <QuotationList services={byQuotation} onQuotation={onQuotation} />
    </Block>
  );
}

// for comparers: every Service at every size, the chosen size lit; a phone shows just that size
function FullList({
  services,
  size,
  picked,
}: {
  services: CatalogueService[];
  size: SizeClass;
  picked: SizeClass | null;
}) {
  const t = useTranslations("public.prices");
  const locale = useLocale();
  const listed = services.filter((s) => s.pricing === "size_class");
  const lit = (s: SizeClass) => (s === size ? (picked ? "bg-foreground/[0.06]" : "") : "max-md:hidden");
  return (
    <Disclosure className="mt-10 border-t border-border pt-5">
      <Disclosure.Heading>
        <Disclosure.Trigger className="flex items-center gap-2 text-sm font-medium">
          {t("fullList")}
          <Disclosure.Indicator />
        </Disclosure.Trigger>
      </Disclosure.Heading>
      <Disclosure.Content>
        <Disclosure.Body className="mt-4 overflow-x-auto">
          <table className="w-full text-sm md:min-w-[560px]">
            <thead>
              <tr className="text-left">
                <th scope="col" className="pb-3 text-xs font-normal text-muted">
                  {t("service")}
                </th>
                {SIZE_CLASSES.map((s) => (
                  <th
                    key={s}
                    scope="col"
                    className={`w-24 border-t-2 pt-3 pr-3 pb-3 text-right font-normal ${s === picked ? "border-foreground" : "border-transparent"} ${lit(s)}`}
                  >
                    <Plate>{s}</Plate>
                    {s === picked && <span className="sr-only"> {t("yourSize")}</span>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="border-t border-border">
              {listed.map((service) => (
                <tr key={service.id} className="border-b border-border">
                  <th scope="row" className="py-3 pr-4 text-left font-normal">
                    {localName(service.name, locale)}
                  </th>
                  {SIZE_CLASSES.map((s) => {
                    const price = priceOf(services, service.code, s);
                    return (
                      <td
                        key={s}
                        className={`py-3 pr-3 text-right tabular-nums ${s === picked ? "wg-display font-semibold text-foreground" : "text-muted"} ${lit(s)}`}
                      >
                        {price === undefined ? "—" : formatPrice(price, locale)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </Disclosure.Body>
      </Disclosure.Content>
    </Disclosure>
  );
}

function TickIcon({ className }: { className: string }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden
      className={`shrink-0 ${className}`}
    >
      <path d="M5 12.5 10 17 19 7" />
    </svg>
  );
}
