import { buttonVariants } from "@heroui/styles";
import { useTranslations } from "next-intl";
import { formatPhone } from "@/lib/phone";

// text pre-fills the message box
export function whatsAppHref(phone: string, text?: string) {
  const href = `https://wa.me/${phone.replace(/\D/g, "")}`;
  return text ? `${href}?text=${encodeURIComponent(text)}` : href;
}

// Call and WhatsApp for a full phone such as "+601100001077"; WhatsApp can be its own number.
// numberShown: the number is already printed beside them, so they say just Call and WhatsApp
export function PhoneLinks({
  phone,
  whatsapp = phone,
  numberShown = false,
}: {
  phone: string;
  whatsapp?: string;
  numberShown?: boolean;
}) {
  const t = useTranslations("phoneLinks");
  const link = buttonVariants({ variant: "secondary", size: "sm" });
  const call = t("call", { phone: formatPhone(phone) });
  const chat = t("whatsapp", { phone: formatPhone(whatsapp) });
  return (
    <>
      <a href={`tel:${phone}`} aria-label={numberShown ? call : undefined} className={link}>
        {numberShown ? t("callShort") : call}
      </a>
      <a
        href={whatsAppHref(whatsapp)}
        target="_blank"
        rel="noreferrer"
        aria-label={numberShown ? chat : undefined}
        className={link}
      >
        {numberShown ? t("whatsappShort") : chat}
      </a>
    </>
  );
}
