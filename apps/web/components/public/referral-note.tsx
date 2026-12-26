import { buttonVariants } from "@heroui/styles";
import { useTranslations } from "next-intl";

// for a visitor who came by a friend's Referral link
export function ReferralNote({ code, href }: { code: string; href: string }) {
  const t = useTranslations("public.referral");
  return (
    <section
      aria-label={t("title")}
      className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
    >
      <p>
        <span className="font-semibold">{t("title")}</span> {t("body", { code })}
      </p>
      <a href={href} className={buttonVariants({ variant: "secondary", size: "sm" })}>
        {t("join")}
      </a>
    </section>
  );
}
