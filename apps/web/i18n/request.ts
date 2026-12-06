import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { LANG_COOKIE, isLocale } from "@/lib/prefs";
import { fetchMe } from "@/lib/server/backend";
import { SITE_HEADER, isSignedInSite } from "@/lib/site";

const SESSION_COOKIE = "__Host-wg_session";

// no locale in the URL: the signed-in Login's language, else the cookie, else English
export default getRequestConfig(async () => {
  const jar = await cookies();
  const site = (await headers()).get(SITE_HEADER);
  // the signed-in layouts and sign-in pages ask for Me anyway, and fetchMe runs once per request
  const me = isSignedInSite(site) && jar.has(SESSION_COOKIE) ? await fetchMe(site).catch(() => null) : null;
  const wanted = me?.uiLanguage ?? jar.get(LANG_COOKIE)?.value;
  const locale = isLocale(wanted) ? wanted : "en";
  return { locale, messages: (await import(`../messages/${locale}.json`)).default };
});
