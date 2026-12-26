import "server-only";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { THEME_COOKIE, isLocale, isThemeChoice } from "@/lib/prefs";
import type { ClubLink } from "@/lib/public-site";
import { REFERRAL_COOKIE, referralCode } from "@/lib/referral";
import { safeReturnTo } from "@/lib/return-to";
import { serverEnv } from "@/lib/server/env";
import type { Locale, ThemeChoice } from "@/lib/prefs";
import { GATE_HEADER, SITE_HEADER, isSite } from "@/lib/site";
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

// how the public site links to WG Club, with the Referral code the visitor came with
export async function clubLink(ref?: unknown): Promise<ClubLink> {
  const { origins, demoMode } = serverEnv();
  const kept = (await cookies()).get(REFERRAL_COOKIE)?.value;
  return { origin: origins.club, demo: demoMode, referral: referralCode(ref) ?? referralCode(kept) };
}

export type LinkSearch = { searchParams: Promise<{ t?: string | string[] }> };

// the one-use token a Dev Inbox link carries
export async function linkToken({ searchParams }: LinkSearch) {
  const { t } = await searchParams;
  return typeof t === "string" && t ? t : null;
}

// "system" until someone picks a theme
export async function savedTheme(): Promise<ThemeChoice> {
  const saved = (await cookies()).get(THEME_COOKIE)?.value;
  return isThemeChoice(saved) ? saved : "system";
}

export const NONCE_HEADER = "x-nonce";
export const requestNonce = async () => (await headers()).get(NONCE_HEADER) ?? undefined;
