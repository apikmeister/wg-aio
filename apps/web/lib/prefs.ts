import type { LANGUAGES, THEME_CHOICES, THEMES } from "@wg/contract";
import type { Site } from "@/lib/site";

export type Theme = (typeof THEMES)[number];
// "system" follows the phone's light or dark setting
export type ThemeChoice = (typeof THEME_CHOICES)[number];
export type Locale = (typeof LANGUAGES)[number];

export const LOCALES = ["en", "ms", "zh-CN"] as const satisfies typeof LANGUAGES;
export const isLocale = (v: unknown): v is Locale => LOCALES.includes(v as Locale);
export const isTheme = (v: unknown): v is Theme => v === "light" || v === "dark";
export const isThemeChoice = (v: unknown): v is ThemeChoice => isTheme(v) || v === "system";

// not HttpOnly: the first paint and the switches read them, and they carry no authority
export const THEME_COOKIE = "__Host-wg_theme";
export const LANG_COOKIE = "__Host-wg_lang";

export const defaultTheme = (site: Site): Theme => (site === "admin" ? "dark" : "light");

const SURFACE: Record<Site, string> = { root: "surf-public", club: "surf-member", admin: "surf-admin" };
export const themeClasses = (theme: Theme, site: Site) => `${theme} wg-${theme} ${SURFACE[site]}`;

export function writePrefCookie(name: typeof THEME_COOKIE | typeof LANG_COOKIE, value: string) {
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Lax; Secure`;
}

// runs before first paint, so the page never flashes the wrong way for the phone
export const FOLLOW_PHONE_THEME =
  'var d=matchMedia("(prefers-color-scheme: dark)").matches,c=document.documentElement.classList,a=d?"light":"dark",b=d?"dark":"light";c.replace(a,b);c.replace("wg-"+a,"wg-"+b)';

export const phoneTheme = (): Theme => (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light");

export function showTheme(theme: Theme) {
  const html = document.documentElement;
  for (const t of ["light", "dark"] as const) {
    html.classList.toggle(t, t === theme);
    html.classList.toggle(`wg-${t}`, t === theme);
  }
}

export function applyTheme(choice: ThemeChoice) {
  showTheme(choice === "system" ? phoneTheme() : choice);
  writePrefCookie(THEME_COOKIE, choice);
}
