import type { LANGUAGES, THEMES } from "@wg/contract";
import type { Site } from "@/lib/site";

export type Theme = (typeof THEMES)[number];
export type Locale = (typeof LANGUAGES)[number];

export const LOCALES = ["en", "ms", "zh-CN"] as const satisfies typeof LANGUAGES;
export const isLocale = (v: unknown): v is Locale => LOCALES.includes(v as Locale);
export const isTheme = (v: unknown): v is Theme => v === "light" || v === "dark";

// not HttpOnly: the first paint and the switches read them, and they carry no authority
export const THEME_COOKIE = "__Host-wg_theme";
export const LANG_COOKIE = "__Host-wg_lang";

export const defaultTheme = (site: Site): Theme => (site === "admin" ? "dark" : "light");

const SURFACE: Record<Site, string> = { root: "surf-public", club: "surf-member", admin: "surf-admin" };
export const themeClasses = (theme: Theme, site: Site) => `${theme} wg-${theme} ${SURFACE[site]}`;

export function writePrefCookie(name: typeof THEME_COOKIE | typeof LANG_COOKIE, value: string) {
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Lax; Secure`;
}

// runs before first paint, so a dark phone never flashes the light page
export const FOLLOW_PHONE_THEME =
  'if(matchMedia("(prefers-color-scheme: dark)").matches){var c=document.documentElement.classList;c.replace("light","dark");c.replace("wg-light","wg-dark")}';

export function showTheme(theme: Theme) {
  const html = document.documentElement;
  for (const t of ["light", "dark"] as const) {
    html.classList.toggle(t, t === theme);
    html.classList.toggle(`wg-${t}`, t === theme);
  }
}

export function applyTheme(theme: Theme) {
  showTheme(theme);
  writePrefCookie(THEME_COOKIE, theme);
}
