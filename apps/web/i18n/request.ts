import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { LANG_COOKIE, isLocale } from "@/lib/prefs";

// no locale in the URL: the cookie decides, set from the Login's language at sign-in
export default getRequestConfig(async () => {
  const wanted = (await cookies()).get(LANG_COOKIE)?.value;
  const locale = isLocale(wanted) ? wanted : "en";
  return { locale, messages: (await import(`../messages/${locale}.json`)).default };
});
