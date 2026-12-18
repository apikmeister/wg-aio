import { buttonVariants } from "@heroui/styles";
import { useTranslations } from "next-intl";

// text pre-fills the message box
export function whatsAppHref(phone: string, text?: string) {
  const href = `https://wa.me/${phone.replace(/\D/g, "")}`;
  return text ? `${href}?text=${encodeURIComponent(text)}` : href;
}

// Call and WhatsApp for a full phone such as "+601100001077"
export function PhoneLinks({ phone }: { phone: string }) {
  const t = useTranslations("phoneLinks");
  const link = buttonVariants({ variant: "secondary", size: "sm" });
  return (
    <>
      <a href={`tel:${phone}`} className={link}>
        {t("call", { phone })}
      </a>
      <a href={whatsAppHref(phone)} target="_blank" rel="noreferrer" className={link}>
        {t("whatsapp", { phone })}
      </a>
    </>
  );
}
