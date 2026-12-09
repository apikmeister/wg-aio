import type { ReactNode } from "react";

// the site's signature: a Malaysian number-plate tile, white on black in both modes, for Size Class only
export function Plate({
  children,
  size = "sm",
  decorative = false,
}: {
  children: ReactNode;
  size?: "sm" | "lg";
  decorative?: boolean;
}) {
  const dims = size === "lg" ? "h-9 min-w-14 rounded-[6px] px-3 text-lg" : "h-5 min-w-7 rounded-[4px] px-1.5 text-xs";
  return (
    <span
      aria-hidden={decorative || undefined}
      className={`wg-dark wg-display inline-grid shrink-0 place-items-center bg-background leading-none font-semibold text-foreground ring-1 ring-white/30 ring-inset ${dims}`}
    >
      {children}
    </span>
  );
}
