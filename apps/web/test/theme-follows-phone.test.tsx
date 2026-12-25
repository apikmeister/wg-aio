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

function renderToggle(followPhone: boolean) {
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <ThemeProvider initial="light" followPhone={followPhone}>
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

describe("the public site's light or dark", () => {
  it("follows the phone until the visitor picks one", () => {
    const phone = phoneSetting(true);
    renderToggle(true);
    expect(html().contains("dark")).toBe(true);
    expect(screen.getByRole("button", { name: "Switch to light mode" })).toBeTruthy();

    phone.change(false);
    expect(html().contains("light")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Switch to dark mode" }));
    expect(html().contains("dark")).toBe(true);
    // picked now, so the phone no longer decides
    phone.change(false);
    expect(html().contains("dark")).toBe(true);
  });

  it("keeps a theme the visitor already picked", () => {
    phoneSetting(true);
    renderToggle(false);
    expect(html().contains("dark")).toBe(false);
    expect(screen.getByRole("button", { name: "Switch to dark mode" })).toBeTruthy();
  });
});
