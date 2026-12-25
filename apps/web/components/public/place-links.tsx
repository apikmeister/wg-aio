import type { ReactNode } from "react";
import { buttonVariants } from "@heroui/styles";
import { useLocale, useTranslations } from "next-intl";
import { whatsAppHref } from "@/components/phone-links";
import { localName } from "@/lib/club";
import type { PublicBranch } from "@/lib/public-site";

// Directions, Call and WhatsApp for a Branch or the showroom, each a full 44 px tap target
const tapTarget = (primary = false) =>
  `${buttonVariants({ variant: primary ? "primary" : "secondary" })} min-h-11 flex-1`;

// with no saved map link, a search for the address still lands on the place
const mapsSearch = (address: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

// label names the place too, where several sets of these links share a page
type PlaceLinkProps = { children: ReactNode; label?: string | undefined };

export function DirectionsLink({
  address,
  mapUrl,
  label,
  children,
}: PlaceLinkProps & { address: string; mapUrl: string | null }) {
  return (
    <a href={mapUrl ?? mapsSearch(address)} target="_blank" rel="noreferrer" aria-label={label} className={tapTarget()}>
      {children}
    </a>
  );
}

export function CallLink({ phone, label, children }: PlaceLinkProps & { phone: string }) {
  return (
    <a href={`tel:${phone}`} aria-label={label} className={tapTarget()}>
      {children}
    </a>
  );
}

export function WhatsAppLink({
  phone,
  text,
  primary = false,
  label,
  children,
}: PlaceLinkProps & { phone: string; text: string; primary?: boolean }) {
  return (
    <a
      href={whatsAppHref(phone, text)}
      target="_blank"
      rel="noreferrer"
      aria-label={label}
      className={tapTarget(primary)}
    >
      {children}
    </a>
  );
}

export function BranchWhatsApp({
  branch,
  primary = false,
  label,
  children,
}: PlaceLinkProps & { branch: PublicBranch; primary?: boolean }) {
  const t = useTranslations("public.branches");
  const message = t("whatsappMessage", { branch: localName(branch.name, useLocale()) });
  return (
    <WhatsAppLink phone={branch.phone} text={message} primary={primary} label={label}>
      {children}
    </WhatsAppLink>
  );
}
