import { useId } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Chip, ProgressBar } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useLocale, useTranslations } from "next-intl";
import type { ClubHome, ClubTier, OwnedVehicle } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount } from "@/lib/format";

export function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="wg-display text-lg font-semibold">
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
    <Link href={href} className="self-start text-sm font-semibold underline-offset-4 hover:underline">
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

// a radio or checkbox drawn as a tappable card
export const choiceCard =
  "w-full rounded-[var(--radius)] border border-border bg-surface p-3 data-[selected=true]:border-accent";

// the hint for the first step still missing, or null once the form can be sent
export const firstMissing = (steps: [missing: boolean, hint: string][]) =>
  steps.find(([missing]) => missing)?.[1] ?? null;

// the flow's main action, kept above the thumb while the form scrolls; `next` says why it can't be pressed yet
export function BottomBar({ label, next, children }: { label?: string; next?: string | null; children: ReactNode }) {
  return (
    <div
      role={label ? "group" : undefined}
      aria-label={label}
      className="wg-bottom-bar sticky z-10 -mx-4 flex flex-col gap-2 border-t border-separator bg-background/95 px-4 py-3 backdrop-blur"
    >
      {next && <p className="text-sm font-semibold text-muted">{next}</p>}
      {children}
    </div>
  );
}

export function ArrowUpRight() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M7 17 17 7M8 7h9v9" />
    </svg>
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
        {vehicle.plate && <span className="wg-display font-semibold text-foreground">{vehicle.plate}</span>}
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

export function BookCareLink({ vehicleId }: { vehicleId: string }) {
  const t = useTranslations("club.vehicle");
  return (
    <Link href={`/book?vehicle=${vehicleId}`} className={buttonVariants({ variant: "primary", size: "sm" })}>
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
