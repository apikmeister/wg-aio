import type { LANGUAGES, THEMES } from "@wg/contract";
import type { Site } from "@/lib/site";

export type Mode = (typeof THEMES)[number];
export type Locale = (typeof LANGUAGES)[number];

export const LOCALES = ["en", "ms", "zh-CN"] as const satisfies typeof LANGUAGES;
export const isLocale = (v: unknown): v is Locale => LOCALES.includes(v as Locale);
export const isMode = (v: unknown): v is Mode => v === "light" || v === "dark";

// not HttpOnly: the first paint and the switches read them, and they carry no authority
export const THEME_COOKIE = "__Host-wg_theme";
export const LANG_COOKIE = "__Host-wg_lang";

// the Admin Portal starts dark, the Member App and public site light
export const defaultMode = (site: Site): Mode => (site === "admin" ? "dark" : "light");

const SURFACE: Record<Site, string> = { root: "surf-public", club: "surf-member", admin: "surf-admin" };
export const themeClasses = (mode: Mode, site: Site) => `${mode} wg-${mode} ${SURFACE[site]}`;

export function writePrefCookie(name: typeof THEME_COOKIE | typeof LANG_COOKIE, value: string) {
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=31536000; SameSite=Lax; Secure`;
}
