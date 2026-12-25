import { useTranslations } from "next-intl";

const TONE =
  "bg-[linear-gradient(135deg,var(--default),var(--surface-secondary))] ring-1 ring-border ring-inset text-[11px] leading-snug font-medium text-muted";

// where a real, credited WG photo goes, saying what it should show; slim is a one-line strip
export function PhotoSlot({
  what,
  labelAt = "start",
  slim = false,
  className = "",
}: {
  what: string;
  labelAt?: "start" | "end";
  slim?: boolean;
  className?: string;
}) {
  const label = useTranslations("public")("photo", { what });
  if (slim) {
    return (
      <div role="img" aria-label={label} className={`flex min-h-11 items-center px-4 py-2 ${TONE} ${className}`}>
        {label}
      </div>
    );
  }
  return (
    <div role="img" aria-label={label} className={`relative overflow-hidden ${TONE} ${className}`}>
      <span className={`absolute bottom-3 max-w-[calc(100%-1.5rem)] ${labelAt === "end" ? "right-3" : "left-3"}`}>
        {label}
      </span>
    </div>
  );
}
