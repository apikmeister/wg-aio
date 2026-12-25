// @vitest-environment jsdom
import { screen, within } from "@testing-library/react";
import { createTranslator } from "next-intl";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import { DemoNav } from "@/components/demo/demo-nav";
import { setTestEnv } from "./support/env";
import { renderInApp } from "./support/render";

const nav = vi.hoisted(() => ({ path: "/demo" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => nav.path,
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace?: string) =>
    createTranslator({ locale: "en", messages: en, ...(namespace ? { namespace: namespace as "app" } : {}) }),
}));

async function renderLayout() {
  const { default: DemoLayout } = await import("@/app/root/demo/layout");
  return renderInApp(await DemoLayout({ children: <main>Page</main> }));
}

const links = () =>
  within(screen.getByRole("navigation", { name: "Demo" }))
    .getAllByRole("link")
    .map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("aria-current")]);

// HeroUI is slow to load the first time
beforeAll(async () => {
  await import("@/app/root/demo/layout");
}, 60_000);

beforeEach(() => {
  nav.path = "/demo";
  setTestEnv({ DEMO_MODE: "true" });
});

describe("the demo nav", () => {
  it("links the hub and every demo page, with the hub marked on the hub", async () => {
    await renderLayout();
    expect(links()).toEqual([
      ["Demo Hub", "/demo", "page"],
      ["Dev Inbox", "/demo/inbox", null],
      ["Roadmap", "/demo/roadmap", null],
      ["How it's built and run", "/demo/how-its-built", null],
    ]);
  });

  it.each([
    ["/demo/inbox", "Dev Inbox"],
    ["/demo/roadmap", "Roadmap"],
    ["/demo/how-its-built", "How it's built and run"],
  ])("marks %s as the page you're on, and only that one", (path, label) => {
    nav.path = path;
    renderInApp(<DemoNav />);
    expect(links().filter(([, , current]) => current === "page")).toEqual([[label, path, "page"]]);
  });

  it("isn't there outside Demo Mode", async () => {
    setTestEnv({ DEMO_MODE: "false" });
    await renderLayout();
    expect(screen.queryByRole("navigation", { name: "Demo" })).toBeNull();
    expect(screen.getByText("Page")).toBeTruthy();
  });
});
