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
import { EmptyState } from "@/components/states";
import { localName } from "@/lib/club";
import { formatPrice } from "@/lib/format";
import type { SizeClass } from "@/lib/handoff";
import {
  FIXES,
  INSIDE,
  LADDER,
  extraOffered,
  listTotal,
  polishOf,
  priceOf,
  quotedServices,
  stepOffered,
} from "@/lib/public-site";
import type {
  CatalogueService,
  Choice,
  Extra,
  Loaded,
  Polish,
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
  onClub: () => void;
};

// a picked tile by the name it has on the site, with its swirl level when it has one
export function useTileName() {
  const t = useTranslations("public.prices");
  return (tile: TilePick) => {
    if (tile.kind === "extra") return t(`extras.${tile.id}`);
    const step = t(`steps.${tile.id}.name`);
    if (!tile.polish) return step;
    return t("withSwirls", { step, swirls: t(tile.polish === "fine_polish" ? "deep" : "light") });
  };
}

// the second dark moment: the price "bay", dark in both modes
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
    <section
      id="prices"
      aria-labelledby="prices-h"
      className="dark wg-dark scroll-mt-16 bg-bay bg-[linear-gradient(to_bottom,rgba(255,255,255,0.05),transparent_280px)] text-foreground"
    >
      <div className="mx-auto flex max-w-6xl flex-col px-4 py-16 md:px-6">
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
  onClub,
}: Props & { services: CatalogueService[] }) {
  const t = useTranslations("public.prices");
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

      <Block title={t("outside")} hint={t("pickOne")}>
        <div className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-2 md:mx-0 md:grid md:grid-cols-4 md:overflow-visible md:px-0 md:pb-0">
          {LADDER.filter((step) => stepOffered(services, step, size)).map((step) => (
            <LadderStep
              key={step.id}
              step={step}
              amount={listTotal(services, step.codes(polishOf(choice, step.id)), size)}
              polish={polishOf(choice, step.id)}
              chosen={choice.step === step.id}
              onToggle={() => toggleStep(step)}
              onPick={(polish) => pickStep(step, polish)}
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
          id={group}
          title={t(group)}
          codes={codes.filter((code) => extraOffered(services, code, size))}
          services={services}
          size={size}
          value={choice.extras}
          onChange={(ticked) => setExtras(codes, ticked)}
        />
      ))}

      <FilmBlock services={services} onQuotation={onQuotation} />
      <FullList services={services} size={size} picked={picked} />

      <div className="mt-10 grid gap-6 border-t border-border pt-8 sm:grid-cols-3">
        {(["inspect", "recommend", "detail"] as const).map((key) => (
          <p key={key} className="text-sm text-pretty text-muted">
            <span className="wg-display block text-xl font-semibold text-foreground">{t(key)}</span>
            {t(`${key}Body`)}
          </p>
        ))}
      </div>
      <p className="mt-8 text-sm text-muted">
        {t.rich("bookLine", {
          club: (chunks) => (
            <button type="button" onClick={onClub} className="text-foreground underline underline-offset-4">
              {chunks}
            </button>
          ),
        })}
      </p>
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
    <div id={anchor} {...(named ? { role: "group", "aria-labelledby": id } : {})} className="mt-14 scroll-mt-6">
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
      className="grid scroll-mt-24 grid-cols-2 gap-3 md:grid-cols-4"
    >
      {SIZE_CLASSES.map((s) => (
        <Radio
          key={s}
          value={s}
          onPress={() => onSize(s)}
          className="flex cursor-pointer items-center gap-3 rounded-2xl border border-border p-3 transition-colors hover:bg-white/[0.04] data-[selected=true]:border-accent data-[selected=true]:bg-white/[0.07] md:p-4"
        >
          <Plate size="lg" decorative>
            {s}
          </Plate>
          <Radio.Content className="flex min-w-0 flex-col items-start gap-0">
            <Label className="text-sm font-medium">{t(`sizes.${s}.name`)}</Label>
            <Description className="text-xs text-muted">{t(`sizes.${s}.examples`)}</Description>
          </Radio.Content>
        </Radio>
      ))}
    </RadioGroup>
  );
}

function LadderStep({
  step,
  amount,
  polish,
  chosen,
  onToggle,
  onPick,
}: {
  step: Step;
  amount: number;
  polish: Polish;
  chosen: boolean;
  onToggle: () => void;
  onPick: (polish?: Polish) => void;
}) {
  const t = useTranslations("public.prices");
  const locale = useLocale();
  const id = useId();
  const priceId = useId();
  const name = t(`steps.${step.id}.name`);
  return (
    // the whole card is the target; Choose is there for the keyboard
    <div
      role="group"
      aria-labelledby={id}
      onClick={(e) => {
        if (!(e.target as Element).closest("button")) onPick();
      }}
      className={`flex w-[78%] shrink-0 cursor-pointer snap-start flex-col rounded-2xl border p-5 transition-colors sm:w-[46%] md:w-auto ${
        chosen ? "border-accent bg-white/[0.07]" : "border-border hover:bg-white/[0.04]"
      }`}
    >
      <h4 id={id} className="text-sm font-medium">
        {name}
      </h4>
      <p id={priceId} className="wg-display mt-2 text-4xl font-semibold tabular-nums">
        {formatPrice(amount, locale)}
      </p>
      <div role="img" aria-label={t("shine", { level: step.shine })} className="mt-4 flex gap-1">
        {[1, 2, 3, 4].map((level) => (
          <span
            key={level}
            className={`h-1.5 flex-1 rounded-full ${level <= step.shine ? "bg-accent" : "bg-white/15"}`}
          />
        ))}
      </div>
      <ul className="mt-5 mb-5 flex flex-col gap-1.5 text-sm">
        {(t.raw(`steps.${step.id}.ticks`) as string[]).map((tick) => (
          <li key={tick} className="flex gap-2">
            <TickIcon />
            {tick}
          </li>
        ))}
      </ul>
      {step.swirls && (
        <div className="mb-5 flex flex-col gap-2">
          <ToggleButtonGroup
            aria-label={t("swirls", { step: name })}
            selectionMode="single"
            disallowEmptySelection
            fullWidth
            size="sm"
            selectedKeys={[polish]}
            onSelectionChange={(keys) => {
              const [picked] = keys;
              if (picked === "basic_polish" || picked === "fine_polish") onPick(picked);
            }}
          >
            <ToggleButton id="basic_polish" onPress={() => onPick("basic_polish")}>
              {t("light")}
            </ToggleButton>
            <ToggleButton id="fine_polish" onPress={() => onPick("fine_polish")}>
              {t("deep")}
            </ToggleButton>
          </ToggleButtonGroup>
          <p className="text-xs text-muted">{t("notSure")}</p>
        </div>
      )}
      <ToggleButton
        isSelected={chosen}
        onChange={onToggle}
        aria-describedby={priceId}
        className="mt-auto h-11 data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground"
      >
        {chosen ? t("chosen") : t("choose")}
      </ToggleButton>
    </div>
  );
}

function ExtrasBlock({
  id,
  title,
  codes,
  services,
  size,
  value,
  onChange,
}: {
  id: string;
  title: string;
  codes: Extra[];
  services: CatalogueService[];
  size: SizeClass;
  value: string[];
  onChange: (picked: string[]) => void;
}) {
  const t = useTranslations("public.prices");
  const locale = useLocale();
  if (codes.length === 0) return null;
  return (
    <Block id={id} title={title} hint={t("addAny")} named={false}>
      <CheckboxGroup aria-label={title} value={value} onChange={onChange} className="grid gap-3 sm:grid-cols-2">
        {codes.map((code) => (
          <Checkbox
            key={code}
            value={code}
            className="flex w-full items-center rounded-2xl border border-border px-4 py-3.5 transition-colors hover:bg-white/[0.04] data-[selected=true]:border-accent data-[selected=true]:bg-white/[0.07]"
          >
            <Checkbox.Content className="flex w-full items-center gap-4">
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              <Label className="min-w-0 flex-1 text-sm font-medium">{t(`extras.${code}`)}</Label>
              <span className="wg-display text-lg font-semibold tabular-nums">
                {formatPrice(priceOf(services, code, size)!, locale)}
              </span>
            </Checkbox.Content>
          </Checkbox>
        ))}
      </CheckboxGroup>
    </Block>
  );
}

function FilmBlock({ services, onQuotation }: { services: CatalogueService[]; onQuotation: (code: string) => void }) {
  const t = useTranslations("public.prices");
  const locale = useLocale();
  const quoted = quotedServices(services);
  if (quoted.length === 0) return null;
  return (
    <Block id="film" title={t("film")} hint={t("filmWhere")}>
      <ul className="border-t border-border">
        {quoted.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => onQuotation(s.code)}
              className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 border-b border-border py-4 text-left text-sm transition-colors hover:bg-white/[0.03]"
            >
              <span className="min-w-0 flex-1 font-medium">{localName(s.name, locale)}</span>
              {typeof s.fromSen === "number" && (
                <span className="wg-display text-muted tabular-nums">
                  {t("from", { price: formatPrice(s.fromSen, locale) })}
                </span>
              )}
              <span className="font-medium underline underline-offset-4">{t("getQuote")}</span>
            </button>
          </li>
        ))}
      </ul>
    </Block>
  );
}

// for comparers: every Service at every size, the chosen size lit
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
  const lit = (s: SizeClass) => (s === size ? "bg-white/[0.07]" : "");
  return (
    <Disclosure className="mt-10 border-t border-border pt-5">
      <Disclosure.Heading>
        <Disclosure.Trigger className="flex items-center gap-2 text-sm font-medium">
          {t("fullList")}
          <Disclosure.Indicator />
        </Disclosure.Trigger>
      </Disclosure.Heading>
      <Disclosure.Content>
        <Disclosure.Body className="-mx-4 mt-4 overflow-x-auto px-4 md:mx-0 md:px-0">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="text-left">
                <th scope="col" className="pb-3 text-xs font-normal text-muted">
                  {t("service")}
                </th>
                {SIZE_CLASSES.map((s) => (
                  <th
                    key={s}
                    scope="col"
                    className={`w-24 border-t-2 pt-3 pr-3 pb-3 text-right font-normal ${s === size ? "border-accent" : "border-transparent"} ${lit(s)}`}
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
                        className={`py-3 pr-3 text-right tabular-nums ${s === size ? "wg-display font-semibold text-foreground" : "text-muted"} ${lit(s)}`}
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

function TickIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      aria-hidden
      className="mt-0.5 shrink-0 text-muted"
    >
      <path d="M5 12.5 10 17 19 7" />
    </svg>
  );
}
