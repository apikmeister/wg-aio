import "server-only";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { THEME_COOKIE, defaultTheme, isLocale, isTheme } from "@/lib/prefs";
import { safeReturnTo } from "@/lib/return-to";
import type { Locale, Theme } from "@/lib/prefs";
import { GATE_HEADER, PATH_HEADER, SITE_HEADER, isSite } from "@/lib/site";
import type { Site } from "@/lib/site";

// proxy.ts always sets this from the host, after removing any visitor-sent copy
export async function currentSite(): Promise<Site> {
  const site = (await headers()).get(SITE_HEADER);
  if (!isSite(site)) notFound();
  return site;
}

export const onGate = async () => (await headers()).get(GATE_HEADER) === "1";

// the language this request is read in, English if it isn't one of ours
export async function requestLocale(): Promise<Locale> {
  const wanted = await getLocale();
  return isLocale(wanted) ? wanted : "en";
}

export type SignInSearch = { searchParams: Promise<{ persona?: string | string[]; next?: string | string[] }> };

export async function pickedPersona({ searchParams }: SignInSearch) {
  const { persona } = await searchParams;
  return typeof persona === "string" ? persona : null;
}

export async function returnTo({ searchParams }: SignInSearch) {
  return safeReturnTo((await searchParams).next);
}

export type LinkSearch = { searchParams: Promise<{ t?: string | string[] }> };

// the one-use token a Dev Inbox link carries
export async function linkToken({ searchParams }: LinkSearch) {
  const { t } = await searchParams;
  return typeof t === "string" && t ? t : null;
}

export async function currentTheme(site: Site): Promise<Theme> {
  const saved = (await cookies()).get(THEME_COOKIE)?.value;
  return isTheme(saved) ? saved : defaultTheme(site);
}

// the public home page is dark in either theme, from the first paint
export async function onPublicHome(site: Site) {
  const path = (await headers()).get(PATH_HEADER);
  return site === "root" && path?.split("?")[0] === "/";
}
