import { useTranslations } from "next-intl";

export function ProblemTag() {
  const t = useTranslations("jobLists");
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-danger px-2 text-xs leading-5 font-semibold text-danger-foreground">
      <ProblemMark />
      {t("problemReported")}
    </span>
  );
}

export function ProblemMark() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 12 12"
      className="size-3 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <path d="M6 2v4.5M6 9.75v.01" />
    </svg>
  );
}
