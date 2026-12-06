import "server-only";
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { THEME_COOKIE, defaultMode, isMode } from "@/lib/prefs";
import type { Mode } from "@/lib/prefs";
import { SITES, SITE_HEADER } from "@/lib/site";
import type { Site } from "@/lib/site";

// proxy.ts always sets this from the host, after removing any visitor-sent copy
export async function currentSite(): Promise<Site> {
  const site = (await headers()).get(SITE_HEADER);
  if (!SITES.includes(site as Site)) notFound();
  return site as Site;
}

export async function currentMode(site: Site): Promise<Mode> {
  const saved = (await cookies()).get(THEME_COOKIE)?.value;
  return isMode(saved) ? saved : defaultMode(site);
}
