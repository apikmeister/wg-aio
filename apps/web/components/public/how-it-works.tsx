import { useTranslations } from "next-intl";
import { marker } from "@/components/marker";
import { HomeSection } from "@/components/public/home-section";
import { CalendarIcon, ListIcon, ShieldIcon } from "@/components/public/icons";

const STEPS = [
  ["price", ListIcon],
  ["book", CalendarIcon],
  ["inspect", ShieldIcon],
] as const;

export function HowItWorks() {
  const t = useTranslations("public.howItWorks");
  return (
    <HomeSection name={t("name")} title={t.rich("title", marker)}>
      <ol className="grid gap-3 md:grid-cols-3">
        {STEPS.map(([key, Icon], i) => (
          <li
            key={key}
            className="flex min-h-56 flex-col rounded-[20px] bg-surface p-5 ring-1 ring-white/5 md:min-h-72 md:p-6"
          >
            <span className="grid size-10 place-items-center rounded-xl bg-accent text-accent-foreground">
              <Icon />
            </span>
            <span aria-hidden className="mt-auto pt-10 text-xs text-accent tabular-nums">
              {String(i + 1).padStart(2, "0")}
            </span>
            <h3 className="mt-1 text-xl tracking-tight md:text-2xl">{t(`${key}.title`)}</h3>
            <p className="mt-2 text-sm text-pretty text-muted">{t(`${key}.body`)}</p>
          </li>
        ))}
      </ol>
    </HomeSection>
  );
}
