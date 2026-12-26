import { useId } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Chip, ProgressBar } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useLocale, useTranslations } from "next-intl";
import { PhoneLinks } from "@/components/phone-links";
import { localName } from "@/lib/club";
import type { ClubHome, ClubTier, Named, OwnedVehicle } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount } from "@/lib/format";

// anchor: where the bar's "Next" hint can jump to
export function Section({ title, anchor, children }: { title: string; anchor?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section id={anchor} aria-labelledby={id} className="flex scroll-mt-4 flex-col gap-3">
      <h2 id={id} tabIndex={anchor ? -1 : undefined} className="wg-display text-lg font-semibold outline-none">
        {title}
      </h2>
      {children}
    </section>
  );
}

// cards that take their border from the caller, e.g. "border border-border"
export const heroCard = "flex flex-col gap-3 rounded-[var(--radius)] bg-surface p-5 text-surface-foreground";
export const panelCard = "flex flex-col gap-2 rounded-[var(--radius)] bg-surface p-4";

// the link's tap area covers its card, so the card needs "relative"
export const coverLink =
  "underline-offset-4 outline-none hover:underline after:absolute after:inset-0 after:rounded-[var(--radius)] focus-visible:after:ring-2 focus-visible:after:ring-focus";

export const dividedList =
  "flex flex-col divide-y divide-separator rounded-[var(--radius)] border border-border bg-surface";

// Qualifying Points toward the next Tier, as the server counts them
export function TierProgress({
  value,
  max,
  tier,
  children,
}: {
  value: number;
  max: number;
  tier: ClubTier["tier"];
  children: ReactNode;
}) {
  const t = useTranslations("club");
  return (
    <ProgressBar
      aria-label={t("home.progressTo", { tier: t(`tiers.${tier}`) })}
      value={value}
      minValue={0}
      maxValue={max}
      color="accent"
      size="sm"
      className="gap-1.5"
    >
      <ProgressBar.Track>
        <ProgressBar.Fill />
      </ProgressBar.Track>
      <span className="text-xs text-muted">{children}</span>
    </ProgressBar>
  );
}

// how long the Tier is held, and what's left to the next one
export function TierOutlook({ tier }: { tier: ClubTier }) {
  const t = useTranslations("club");
  const locale = useLocale();
  return (
    <>
      {tier.heldUntil && (
        <p className="text-sm text-muted">{t("tier.heldUntil", { date: formatMyt(tier.heldUntil, locale, "date") })}</p>
      )}
      {tier.next ? (
        <TierProgress value={tier.qualifying} max={tier.next.threshold} tier={tier.next.tier}>
          {t("tier.needed", {
            points: formatCount(tier.next.needed, locale),
            tier: t(`tiers.${tier.next.tier}`),
          })}
        </TierProgress>
      ) : (
        <p className="text-sm text-muted">{t("tier.topTier")}</p>
      )}
    </>
  );
}

type Expiry = NonNullable<ClubHome["points"]["soonestExpiry"]>;

// "400 Points expire on Sun, 20 Dec 2026", styled by the caller
export function ExpiryText({ expiry }: { expiry: Expiry }) {
  const t = useTranslations("club.points");
  const locale = useLocale();
  return t("expiring", {
    points: formatCount(expiry.points, locale),
    date: formatMyt(expiry.expiresAt, locale, "date"),
  });
}

// the soonest Points to expire, linked where they can be spent
export function ExpiryLine({ expiry, href }: { expiry: Expiry; href?: string }) {
  const text = <ExpiryText expiry={expiry} />;
  if (!href) return <p className="text-sm font-semibold">{text}</p>;
  return (
    <Link
      href={href}
      className="inline-flex min-h-11 items-center self-start text-sm font-semibold underline-offset-4 hover:underline"
    >
      {text}
    </Link>
  );
}

export function SpendThem() {
  const t = useTranslations("club.points");
  return (
    <Link href="/rewards" className="font-semibold whitespace-nowrap text-foreground underline underline-offset-4">
      {t("spendThem")}
    </Link>
  );
}

// why part of the balance can't be spent yet, one line per reason the server gives
export function HeldLines({ held }: { held: ClubHome["points"]["held"] }) {
  const t = useTranslations("club.points");
  const locale = useLocale();
  return held.map((h) => (
    <p key={h.reason} className="text-sm text-muted">
      {t(`held.${h.reason}`, { points: formatCount(h.points, locale) })}
    </p>
  ));
}

// each Tier's metal, the same in light and dark, so Gold and Black never look alike
const TIER_PAINT: Record<ClubTier["tier"], string> = {
  silver: "bg-[#c3c8d1]",
  gold: "bg-[#d9a53c]",
  platinum: "bg-[#e9e4d6] ring-1 ring-[#8d95a5] ring-inset",
  black: "bg-[#0d0d0d] ring-1 ring-[#8d8674] ring-inset",
};

export function TierBadge({ tier, large = false }: { tier: ClubTier["tier"]; large?: boolean }) {
  const t = useTranslations("club.tiers");
  const size = large ? "gap-2 px-2.5 py-1 text-base" : "gap-1.5 px-2 py-0.5 text-xs";
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-md border border-border bg-surface font-bold text-foreground ${size}`}
    >
      <span aria-hidden className={`rotate-45 rounded-[2px] ${large ? "size-3" : "size-2"} ${TIER_PAINT[tier]}`} />
      {t(tier)}
    </span>
  );
}

// the balance card Rewards and Points share; each page adds its own lines under it
export function PointsSummary({
  spendable,
  expiry,
  debt,
  spendLink = true,
  children,
}: {
  spendable: number;
  expiry: Expiry | null | undefined;
  debt: number;
  // off where the Rewards are already on the page
  spendLink?: boolean;
  children?: ReactNode;
}) {
  const t = useTranslations("club.points");
  const locale = useLocale();
  const id = useId();
  return (
    <section aria-labelledby={id} className={`${heroCard} border border-border`}>
      <h2 id={id} className="text-sm font-semibold text-muted">
        {t("ready")}
      </h2>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="wg-display text-5xl leading-none font-bold tabular-nums">
          {formatCount(spendable, locale)}
        </span>
        <span className="font-semibold">{t("title")}</span>
      </p>
      {expiry && (
        <p className="text-sm font-semibold">
          <ExpiryText expiry={expiry} />
          {spendLink && (
            <>
              {" · "}
              <SpendThem />
            </>
          )}
        </p>
      )}
      {debt > 0 && (
        <p className="rounded-xl bg-danger-soft px-3 py-2 text-sm font-semibold text-danger-soft-foreground">
          {t("debtLine", { points: formatCount(debt, locale) })}
        </p>
      )}
      {children}
    </section>
  );
}

// a radio or checkbox drawn as a tappable card
export const choiceCard =
  "wg-choice w-full rounded-[var(--radius)] border border-border bg-surface p-3 data-[selected=true]:border-foreground";

// the hint for the first step still missing, or null once the form can be sent
export const firstMissing = (steps: [missing: boolean, hint: string][]) =>
  steps.find(([missing]) => missing)?.[1] ?? null;

function jump(anchor: string) {
  const section = document.getElementById(anchor);
  section?.scrollIntoView?.({ block: "start" });
  section?.querySelector("h2")?.focus({ preventScroll: true });
}

// the flow's main action, kept above the thumb while the form scrolls; `next` says why it can't be pressed yet
export function BottomBar({
  label,
  next,
  jumpTo,
  fix,
  children,
}: {
  label?: string;
  next?: string | null;
  // the section the hint is about; tapping the hint goes there
  jumpTo?: string | null | undefined;
  // a button that settles the hint on the spot
  fix?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      role={label ? "group" : undefined}
      aria-label={label}
      className="wg-bottom-bar sticky z-10 -mx-4 flex flex-col gap-2 border-t border-separator bg-background px-4 py-3"
    >
      {next && jumpTo && !fix ? (
        <button
          type="button"
          onClick={() => jump(jumpTo)}
          className="inline-flex min-h-11 items-center self-start text-left text-sm font-semibold"
        >
          <span className="underline underline-offset-4">{next}</span>
        </button>
      ) : (
        (next || fix) && (
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            {next && <p className="min-w-0 text-sm font-semibold text-muted">{next}</p>}
            {fix}
          </div>
        )
      )}
      {children}
    </div>
  );
}

// plate, colour and Size Class, with any extra chips after the size
export function VehicleFacts({
  vehicle,
  children,
}: {
  vehicle: Pick<OwnedVehicle, "plate" | "colour" | "sizeClass">;
  children?: ReactNode;
}) {
  const t = useTranslations("club.garage");
  const tSizes = useTranslations("club.sizes");
  return (
    <>
      <p className="text-sm text-muted">
        {vehicle.plate && (
          <span className="wg-display font-semibold whitespace-nowrap text-foreground">{vehicle.plate}</span>
        )}
        {vehicle.colour && <span> · {vehicle.colour}</span>}
      </p>
      <div className="flex flex-wrap gap-1.5">
        <Chip size="sm" variant="soft">
          {t("size", { size: tSizes(vehicle.sizeClass) })}
        </Chip>
        {children}
      </div>
    </>
  );
}

// says which page Book was pressed on, so its back link returns there; a car's own page is the default
export function useBookFrom() {
  const path = usePathname();
  return path === "/" ? "&from=home" : path === "/garage" ? "&from=garage" : "";
}

export function BookCareLink({ vehicleId }: { vehicleId: string }) {
  const t = useTranslations("club.vehicle");
  const from = useBookFrom();
  return (
    <Link href={`/book?vehicle=${vehicleId}${from}`} className={buttonVariants({ variant: "primary", size: "sm" })}>
      {t("bookCare")}
    </Link>
  );
}

export function HeldNotice({ plate }: { plate: string | null }) {
  const t = useTranslations("club");
  return (
    <div className="flex flex-col items-start gap-2 rounded-[var(--radius)] border border-warning/40 bg-surface p-4">
      <Chip size="sm" variant="soft" color="warning">
        {t("garage.held")}
      </Chip>
      <p className="text-sm text-muted">{t("vehicle.heldBody", { plate: plate ?? t("garage.noPlate") })}</p>
    </div>
  );
}

// a way to ask the Branch, wherever a Member might get stuck
export function BranchContact({ branch }: { branch: { name: Named; phone: string; whatsapp: string } }) {
  const t = useTranslations("club");
  const locale = useLocale();
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-muted">{t("askBranch", { branch: localName(branch.name, locale) })}</p>
      <div className="flex flex-wrap gap-2">
        <PhoneLinks phone={branch.phone} whatsapp={branch.whatsapp} />
      </div>
    </div>
  );
}
