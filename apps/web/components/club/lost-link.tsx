"use client";

import Link from "next/link";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { whatsAppHref } from "@/components/phone-links";
import { api, dataOrThrow } from "@/lib/api/browser";
import { localName } from "@/lib/club";

// a link to something that isn't there, or isn't this Member's: what happened, then their own list or a Branch
export function LostLink({
  title,
  body,
  money,
  to,
}: {
  title: string;
  body: string;
  // whether anything was charged, for a payment link
  money?: string;
  to: { href: string; label: string };
}) {
  const t = useTranslations("club.lostLink");
  const locale = useLocale();
  const branches = useQuery({
    queryKey: ["club", "branches"],
    queryFn: () => dataOrThrow(api.GET("/api/club/branches")),
  });
  const list = branches.data?.branches ?? [];
  const tap = (variant: "primary" | "secondary") => `${buttonVariants({ variant })} min-h-11 w-full`;

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <h1 className="wg-display text-2xl font-bold text-balance">{title}</h1>
        <p className="text-sm text-pretty text-muted">{body}</p>
        {money && <p className="text-sm font-semibold">{money}</p>}
      </div>
      <Link href={to.href} className={tap("primary")}>
        {to.label}
      </Link>
      {list.length > 0 && (
        <div className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">{t("askBranch")}</h2>
          {list.map((branch) => {
            const name = localName(branch.name, locale);
            return (
              <a
                key={branch.id}
                href={whatsAppHref(branch.whatsapp, t("message", { branch: name }))}
                target="_blank"
                rel="noreferrer"
                className={tap("secondary")}
              >
                {t("whatsapp", { branch: name })}
              </a>
            );
          })}
        </div>
      )}
    </section>
  );
}
