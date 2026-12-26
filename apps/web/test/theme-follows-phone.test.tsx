// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider, ThemeToggle } from "@/components/theme";
import en from "@/messages/en.json";

// a phone's light or dark setting that can change while the page is open
function phoneSetting(dark: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    matches: dark,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
  };
  vi.stubGlobal("matchMedia", () => query);
  return {
    change(next: boolean) {
      query.matches = next;
      act(() => listeners.forEach((fn) => fn()));
    },
  };
}

function renderToggle(choice: "light" | "dark" | "system") {
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <ThemeProvider initial="light" choice={choice}>
        <ThemeToggle />
      </ThemeProvider>
    </NextIntlClientProvider>,
  );
}

const html = () => document.documentElement.classList;

afterEach(() => {
  vi.unstubAllGlobals();
  html().remove("dark", "wg-dark", "light", "wg-light");
  document.cookie = "__Host-wg_theme=; Max-Age=0; Path=/";
});

const pick = async (now: string, choice: string) => {
  fireEvent.click(screen.getByRole("button", { name: `Theme: ${now}` }));
  await screen.findByRole("menu");
  fireEvent.click(screen.getByRole("menuitemradio", { name: choice }));
};

describe("light or dark", () => {
  it("follows the phone until a theme is picked, and goes back to it on Match device", async () => {
    const phone = phoneSetting(true);
    renderToggle("system");
    expect(html().contains("dark")).toBe(true);

    phone.change(false);
    expect(html().contains("light")).toBe(true);

    await pick("Match device", "Dark");
    expect(html().contains("dark")).toBe(true);
    expect(document.cookie).toContain("__Host-wg_theme=dark");
    // picked now, so the phone no longer decides
    phone.change(false);
    expect(html().contains("dark")).toBe(true);

    await pick("Dark", "Match device");
    expect(html().contains("light")).toBe(true);
    expect(document.cookie).toContain("__Host-wg_theme=system");
    phone.change(true);
    expect(html().contains("dark")).toBe(true);
  });

  it("keeps a theme already picked", () => {
    phoneSetting(true);
    renderToggle("light");
    expect(html().contains("dark")).toBe(false);
    expect(screen.getByRole("button", { name: "Theme: Light" })).toBeTruthy();
  });
});
