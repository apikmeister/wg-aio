// @vitest-environment jsdom
import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AdminNotFound from "@/app/admin/(shell)/not-found";
import ClubNotFound from "@/app/club/(app)/not-found";
import { request, resetRequest } from "./support/public-request";
import { renderInApp } from "./support/render";

const stubs = vi.hoisted(() => () => import("./support/public-request"));
vi.mock("next-intl/server", async () => (await stubs()).nextIntlServer(await vi.importActual("next-intl")));

beforeEach(() => resetRequest());

const signedIn = vi.hoisted(() => ({ role: "owner" }));
vi.mock("@/lib/server/backend", () => ({ requireMe: async () => ({ staff: { role: signedIn.role } }) }));

describe("a missing admin page", () => {
  it.each([
    ["owner", "Go to Dashboard", "/"],
    ["front_desk", "Go to Board", "/board"],
    ["detailer", "Go to My Jobs", "/my-jobs"],
  ])("gives a %s a heading and a full-size way back to where they start", async (role, label, href) => {
    signedIn.role = role;
    renderInApp(await AdminNotFound());
    expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toBeTruthy();
    const back = screen.getByRole("link", { name: label });
    expect(back.getAttribute("href")).toBe(href);
    expect(back.className).toContain("min-h-11");
  });
});

describe("a missing WG Club page", () => {
  it("has a heading and leads back to Home", async () => {
    renderInApp(await ClubNotFound());
    expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to Home" }).getAttribute("href")).toBe("/");
  });

  it("reads in Chinese", async () => {
    request.locale = "zh-CN";
    renderInApp(await ClubNotFound(), "zh-CN");
    expect(screen.getByRole("heading", { level: 1, name: "找不到页面" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "前往首页" })).toBeTruthy();
  });
});
