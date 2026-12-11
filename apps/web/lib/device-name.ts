// first match wins, so the browsers built on Chrome come before Chrome, and Chrome before Safari
const BROWSERS: [RegExp, string][] = [
  [/SamsungBrowser\//, "Samsung Internet"],
  [/Edg(?:e|A|iOS)?\//, "Edge"],
  [/OPR\/|Opera/, "Opera"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Chrome\/|CriOS\//, "Chrome"],
  [/Safari\//, "Safari"],
];

// iPhones and iPads say "like Mac OS X", and Android says Linux
const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/CrOS/, "ChromeOS"],
  [/Windows/, "Windows"],
  [/Macintosh|Mac OS X/, "macOS"],
  [/Linux/, "Linux"],
];

const find = (list: [RegExp, string][], text: string) => list.find(([pattern]) => pattern.test(text))?.[1];

export function deviceName(
  userAgent: string | null,
  on: (browser: string, os: string) => string = (browser, os) => `${browser} on ${os}`,
): string | null {
  if (!userAgent) return null;
  const browser = find(BROWSERS, userAgent);
  const os = find(SYSTEMS, userAgent);
  if (browser && os) return on(browser, os);
  return browser ?? os ?? null;
}
