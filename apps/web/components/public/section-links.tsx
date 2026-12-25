import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { HOME_SECTIONS, sectionHref } from "@/lib/public-site";

export function SectionLinks({
  page = "",
  className,
  clubClassName = "",
  icon,
  onSection,
  onClub,
}: {
  // where the sections are, when that's not the page these links are on
  page?: "/" | "";
  className: string;
  clubClassName?: string;
  icon?: ReactNode;
  onSection?: () => void;
  onClub: () => void;
}) {
  const t = useTranslations("public.nav");
  return (
    <>
      {HOME_SECTIONS.map(([target, key]) => (
        <a key={target} href={sectionHref(target, page)} onClick={onSection} className={className}>
          {t(key)}
          {icon}
        </a>
      ))}
      <button type="button" onClick={onClub} className={`${className} ${clubClassName}`}>
        {t("club")}
        {icon}
      </button>
    </>
  );
}
