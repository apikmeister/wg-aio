// @vitest-environment jsdom
import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setTestEnv } from "./support/env";
import { renderInApp } from "./support/render";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
}));

beforeEach(() => setTestEnv({ DEMO_MODE: "true" }));

async function renderPage(locale: "en" | "ms" | "zh-CN" = "en") {
  const { default: RoadmapPage } = await import("@/app/root/demo/roadmap/page");
  return renderInApp(RoadmapPage(), locale);
}

describe("the Roadmap", () => {
  it("names the Phase 2 work, then the credit line", async () => {
    await renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Roadmap" })).toBeTruthy();
    const phase2 = screen.getByRole("region", { name: "Phase 2" });
    const items = within(phase2)
      .getAllByRole("listitem")
      .map((i) => i.textContent);
    expect(items).toHaveLength(12);
    for (const item of [
      "Events",
      "Partner perks",
      "Wash subscriptions",
      "A real payment gateway",
      "Real WhatsApp, SMS and email sending",
      "Redis caching, only if the Postgres rollups prove too slow",
      "Two-factor sign-in for the Owner",
      "A permissions screen the Owner can edit",
    ]) {
      expect(items).toContain(item);
    }
    const credit = screen.getByText("Concept prototype by Fiqvis, not an official Wheelersgate system");
    expect(phase2.compareDocumentPosition(credit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("exists only in Demo Mode", async () => {
    setTestEnv({ DEMO_MODE: "false" });
    await expect(renderPage()).rejects.toThrow("not found");
  });

  it.each([
    ["ms", "Pelan hala tuju", "Fasa 2"],
    ["zh-CN", "路线图", "第二阶段"],
  ] as const)("reads in %s too", async (locale, title, phase) => {
    await renderPage(locale);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: phase })).getAllByRole("listitem")).toHaveLength(12);
  });
});
