import { useTranslations } from "next-intl";

// where a real, credited WG photo goes, saying what it should show
export function PhotoSlot({
  what,
  labelAt = "start",
  className = "",
}: {
  what: string;
  labelAt?: "start" | "end";
  className?: string;
}) {
  const label = useTranslations("public")("photo", { what });
  return (
    <div
      role="img"
      aria-label={label}
      className={`relative overflow-hidden bg-[linear-gradient(135deg,#3a3a3f_0%,#1d1d21_55%,#2a2a2e_100%)] ring-1 ring-white/5 ring-inset ${className}`}
    >
      <span
        className={`absolute bottom-3 z-[1] max-w-[calc(100%-1.5rem)] rounded-xl bg-black/60 px-2.5 py-1 text-[11px] leading-snug font-medium text-white/85 ${labelAt === "end" ? "right-3" : "left-3"}`}
      >
        {label}
      </span>
    </div>
  );
}
