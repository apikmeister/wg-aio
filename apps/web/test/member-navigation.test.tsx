// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ClubHeader } from "@/components/club/nav";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { notificationsBody } from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const at = { path: "/", search: "" };
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => at.path,
  useSearchParams: () => new URLSearchParams(at.search),
}));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

beforeEach(() => {
  backend.reset();
  at.path = "/";
  at.search = "";
});

const header = () => screen.getByRole("banner");

describe("the WG Club header", () => {
  it("has the bell and the Profile link on every page, and no language or theme switch", () => {
    for (const path of ["/", "/book", "/garage", "/garage/new", "/quotes/new", "/rewards", "/profile", "/pay/x"]) {
      at.path = path;
      const { unmount } = renderInApp(<ClubHeader />);
      expect(
        within(header())
          .getByRole("link", { name: /^Notifications/ })
          .getAttribute("href"),
      ).toBe("/notifications");
      expect(within(header()).getByRole("link", { name: "Profile" }).getAttribute("href")).toBe("/profile");
      expect(within(header()).queryByRole("radiogroup")).toBeNull();
      expect(within(header()).queryByRole("button", { name: /dark mode|light mode/ })).toBeNull();
      unmount();
    }
  });

  it("marks the Profile link while on the Profile", () => {
    at.path = "/profile";
    renderInApp(<ClubHeader />);
    expect(screen.getByRole("link", { name: "Profile" }).getAttribute("aria-current")).toBe("page");
  });

  it("shows the server's unread count on the bell", async () => {
    backend.on("GET /api/club/notifications", { status: 200, body: notificationsBody({ unread: 7 }) });
    renderInApp(<ClubHeader />);
    const bell = await screen.findByRole("link", { name: "Notifications, 7 unread" });
    expect(bell.textContent).toContain("7");
    expect(backend.callsTo("GET /api/club/notifications")[0]?.query.get("limit")).toBe("1");
  });

  it("reads out a large unread count the way the reader writes numbers", async () => {
    backend.on("GET /api/club/notifications", { status: 200, body: notificationsBody({ unread: 1234 }) });
    renderInApp(<ClubHeader />);
    expect(await screen.findByRole("link", { name: "Notifications, 1,234 unread" })).toBeTruthy();
  });

  it("has a plain bell once everything is read, or if the count doesn't load", async () => {
    backend.on("GET /api/club/notifications", { status: 200, body: notificationsBody({ unread: 0 }) });
    const { unmount } = renderInApp(<ClubHeader />);
    await waitFor(() => expect(backend.callsTo("GET /api/club/notifications")).toHaveLength(1));
    expect(await screen.findByRole("link", { name: "Notifications" })).toBeTruthy();
    unmount();

    backend.on("GET /api/club/notifications", problemReply("internal", 500));
    renderInApp(<ClubHeader />, "ms");
    expect(await screen.findByRole("link", { name: "Pemberitahuan" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Profil" })).toBeTruthy();
  });
});
