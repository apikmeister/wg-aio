import type { ReactNode } from "react";
import { buttonVariants } from "@heroui/styles";
import { whatsAppHref } from "@/components/phone-links";

// Directions, Call and WhatsApp for a Branch or the showroom, each a full 44 px tap target
const tapTarget = (variant: "primary" | "secondary") => `${buttonVariants({ variant })} min-h-11 flex-1`;

// with no saved map link, a search for the address still lands on the place
const mapsSearch = (address: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

type Link = { variant?: "primary" | "secondary"; children: ReactNode };

export function DirectionsLink({
  address,
  mapUrl,
  variant = "secondary",
  children,
}: Link & { address: string; mapUrl: string | null }) {
  return (
    <a href={mapUrl ?? mapsSearch(address)} target="_blank" rel="noreferrer" className={tapTarget(variant)}>
      {children}
    </a>
  );
}

export function CallLink({ phone, variant = "secondary", children }: Link & { phone: string }) {
  return (
    <a href={`tel:${phone}`} className={tapTarget(variant)}>
      {children}
    </a>
  );
}

export function WhatsAppLink({ phone, text, variant = "secondary", children }: Link & { phone: string; text: string }) {
  return (
    <a href={whatsAppHref(phone, text)} target="_blank" rel="noreferrer" className={tapTarget(variant)}>
      {children}
    </a>
  );
}
