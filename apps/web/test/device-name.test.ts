import { describe, expect, it } from "vitest";
import { deviceName } from "@/lib/device-name";

const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const ANDROID = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko)";
const on = (browser: string, os: string) => `${browser} on ${os}`;

describe("naming a device from its browser's user-agent", () => {
  it.each([
    [`${WINDOWS} AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36`, "Chrome on Windows"],
    [
      `${WINDOWS} AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0`,
      "Edge on Windows",
    ],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0", "Firefox on Windows"],
    [
      `${WINDOWS} AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0`,
      "Opera on Windows",
    ],
    [`${MAC} AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15`, "Safari on macOS"],
    [`${MAC} AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36`, "Chrome on macOS"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0", "Firefox on macOS"],
    [`${IPHONE} Version/18.1 Mobile/15E148 Safari/604.1`, "Safari on iPhone"],
    [`${IPHONE} CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1`, "Chrome on iPhone"],
    [`${IPHONE} FxiOS/133.0 Mobile/15E148 Safari/605.1.15`, "Firefox on iPhone"],
    [`${IPHONE} EdgiOS/131.0.2903.68 Version/18.0 Mobile/15E148 Safari/604.1`, "Edge on iPhone"],
    [
      "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      "Safari on iPad",
    ],
    [`${ANDROID} Chrome/131.0.0.0 Mobile Safari/537.36`, "Chrome on Android"],
    [
      "Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36",
      "Samsung Internet on Android",
    ],
    ["Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0", "Firefox on Android"],
    [`${ANDROID} Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.2903.70`, "Edge on Android"],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0", "Firefox on Linux"],
    [
      "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "Chrome on ChromeOS",
    ],
    [`${WINDOWS} AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36`, "Chrome on Windows"],
  ])("%s", (userAgent, name) => {
    expect(deviceName(userAgent, on)).toBe(name);
  });

  it("puts the two names together in the reader's words", () => {
    const ua = `${ANDROID} Chrome/131.0.0.0 Mobile Safari/537.36`;
    expect(deviceName(ua, (browser, os) => `${os} 上的 ${browser}`)).toBe("Android 上的 Chrome");
  });

  it("names what it can when it knows only one of the two", () => {
    expect(deviceName("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", on)).toBe("Windows");
    expect(deviceName("Mozilla/5.0 Firefox/133.0", on)).toBe("Firefox");
  });

  it("gives nothing when the string says nothing it knows", () => {
    expect(deviceName("curl/8.7.1", on)).toBeNull();
    expect(deviceName("", on)).toBeNull();
    expect(deviceName(null, on)).toBeNull();
  });
});
