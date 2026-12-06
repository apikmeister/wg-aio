import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { LANG_COOKIE, isLocale } from "@/lib/prefs";
import { currentMe } from "@/lib/server/backend";
import { SITE_HEADER } from "@/lib/site";

// no locale in the URL: the signed-in Login's language, else the cookie, else English
export default getRequestConfig(async () => {
  const me = await currentMe((await headers()).get(SITE_HEADER));
  const wanted = me?.uiLanguage ?? (await cookies()).get(LANG_COOKIE)?.value;
  const locale = isLocale(wanted) ? wanted : "en";
  return { locale, messages: (await import(`../messages/${locale}.json`)).default };
});
