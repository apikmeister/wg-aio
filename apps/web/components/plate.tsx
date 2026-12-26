import type { ReactNode } from "react";

const SIZES = {
  sm: "h-5 min-w-7 shrink-0 rounded-[4px] px-1.5 text-xs",
  lg: "h-9 min-w-14 shrink-0 rounded-[6px] px-3 text-lg",
  // the car itself as a page heading
  hero: "min-h-12 min-w-20 rounded-[8px] px-3 py-1.5 text-3xl tracking-wide break-all uppercase",
  // a whole number plate, which may be long enough to wrap
  full: "min-h-7 min-w-14 rounded-[6px] px-2 py-1 text-base tracking-wide break-all uppercase",
};

const BLACK = "wg-dark bg-background text-foreground ring-white/30";
const QUIET = "text-muted ring-border";

// the site's signature: a Malaysian number-plate tile, white on black in both modes, for a Size Class or a car's plate
export function Plate({
  children,
  size = "sm",
  decorative = false,
  quiet = false,
}: {
  children: ReactNode;
  size?: keyof typeof SIZES;
  decorative?: boolean;
  quiet?: boolean;
}) {
  return (
    <span
      aria-hidden={decorative || undefined}
      className={`wg-display inline-grid place-items-center leading-none font-semibold ring-1 ring-inset ${quiet ? QUIET : BLACK} ${SIZES[size]}`}
    >
      {children}
    </span>
  );
}
