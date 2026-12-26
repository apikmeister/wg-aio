import { useLocale, useTranslations } from "next-intl";
import { intlLocale } from "@/lib/format";

// why a form's button is off: "Still needed: the plate and a Service."
export function StillNeeded({ list }: { list: string[] }) {
  const t = useTranslations("states");
  const locale = useLocale();
  if (list.length === 0) return null;
  return (
    <p className="text-sm font-medium">
      {t("stillNeeded", { list: new Intl.ListFormat(intlLocale(locale)).format(list) })}
    </p>
  );
}
