const ORIGIN = "http://same.invalid";

// a page on this site to come back to after signing in; anything that could leave the site is dropped
export function safeReturnTo(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  if (!value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value, ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== ORIGIN || url.pathname.startsWith("//")) return null;
  if (url.pathname === "/" || url.pathname === "/sign-in" || url.pathname.startsWith("/api/")) return null;
  return `${url.pathname}${url.search}`;
}

export function signInPath(returnTo: unknown) {
  const path = safeReturnTo(returnTo);
  return path ? `/sign-in?${new URLSearchParams({ next: path })}` : "/sign-in";
}
