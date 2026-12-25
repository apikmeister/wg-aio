// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationsScreen } from "@/components/club/notifications";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { BOOKING, JOB, NOTE, notificationsBody } from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/notifications" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const bell = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/club/notifications", { status: 200, body: notificationsBody(over) });

const list = () => screen.findByRole("list", { name: "Notifications" });

beforeEach(() => {
  backend.reset();
  bell();
});

describe("the Notifications page", () => {
  it("lists the server's messages newest first, the unread ones marked, each leading to what it's about", async () => {
    renderInApp(<NotificationsScreen />);
    const rows = within(await list()).getAllByRole("listitem");
    expect(rows).toHaveLength(3);

    expect(within(rows[0]!).getByText("Your Honda Civic FE is ready for collection at Cheras.")).toBeTruthy();
    expect(within(rows[0]!).getByText("Unread")).toBeTruthy();
    expect(within(rows[0]!).getByText(/9 Dec 2026.*15:20/)).toBeTruthy();
    expect(within(rows[0]!).getByRole("link", { name: "Open" }).getAttribute("href")).toBe(`/jobs/${JOB.inProgress}`);
    expect(within(rows[1]!).getByRole("link", { name: "Open" }).getAttribute("href")).toBe("/points");
    expect(within(rows[2]!).getByRole("link", { name: "Open" }).getAttribute("href")).toBe(`/bookings/${BOOKING}`);
    expect(within(rows[2]!).queryByText("Unread")).toBeNull();
    expect(within(rows[2]!).queryByRole("button", { name: "Mark as read" })).toBeNull();
    expect(screen.getByText("2 unread")).toBeTruthy();
  });

  it("marks one as read and shows the list the server has now", async () => {
    backend.on("POST /api/club/notifications/{id}/read", { status: 204 });
    renderInApp(<NotificationsScreen />);
    const rows = within(await list()).getAllByRole("listitem");

    const [ready, ...rest] = notificationsBody().notifications;
    bell({ notifications: [{ ...ready!, readAt: "2026-12-09T15:30:00+08:00" }, ...rest], unread: 1 });
    fireEvent.click(within(rows[0]!).getByRole("button", { name: "Mark as read" }));

    await waitFor(async () => expect(within(await list()).getAllByText("Unread")).toHaveLength(1));
    const [call] = backend.callsTo("POST /api/club/notifications/{id}/read");
    expect(call?.path).toBe(`/api/club/notifications/${NOTE.ready}/read`);
    expect(call?.headers["x-requested-with"]).toBe("wg-web");
    expect(screen.getByText("1 unread")).toBeTruthy();
  });

  it("marks them all as read", async () => {
    backend.on("POST /api/club/notifications/read-all", { status: 204 });
    renderInApp(<NotificationsScreen />);
    await list();

    bell({
      notifications: notificationsBody().notifications.map((n) => ({ ...n, readAt: "2026-12-09T15:30:00+08:00" })),
      unread: 0,
    });
    fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));

    await waitFor(() => expect(screen.queryByText("Unread")).toBeNull());
    expect(backend.callsTo("POST /api/club/notifications/read-all")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Mark all as read" })).toBeNull();
    expect(screen.getByText("All read")).toBeTruthy();
  });

  it("marks each message's text with the language the server wrote it in", async () => {
    bell({
      language: "ms",
      notifications: [{ ...notificationsBody().notifications[0]!, text: "Kereta anda sedia untuk diambil." }],
    });
    renderInApp(<NotificationsScreen />);
    const rows = within(await list()).getAllByRole("listitem");
    expect(within(rows[0]!).getByText("Kereta anda sedia untuk diambil.").getAttribute("lang")).toBe("ms");
    expect(within(rows[0]!).getByText("Unread").closest("[lang]")?.getAttribute("lang")).not.toBe("ms");
  });

  it("marks a message as read when it's opened", async () => {
    backend.on("POST /api/club/notifications/{id}/read", { status: 204 });
    renderInApp(<NotificationsScreen />);
    const rows = within(await list()).getAllByRole("listitem");

    fireEvent.click(within(rows[1]!).getByRole("link", { name: "Open" }));

    await waitFor(() => expect(backend.callsTo("POST /api/club/notifications/{id}/read")).toHaveLength(1));
    expect(backend.callsTo("POST /api/club/notifications/{id}/read")[0]?.path).toBe(
      `/api/club/notifications/${NOTE.points}/read`,
    );
  });

  it("doesn't mark an already-read message again when it's opened", async () => {
    renderInApp(<NotificationsScreen />);
    const rows = within(await list()).getAllByRole("listitem");
    fireEvent.click(within(rows[2]!).getByRole("link", { name: "Open" }));
    await new Promise((r) => setTimeout(r, 50));
    expect(backend.callsTo("POST /api/club/notifications/{id}/read")).toHaveLength(0);
  });

  it("shows why marking failed, and keeps the message unread", async () => {
    backend.on("POST /api/club/notifications/{id}/read", problemReply("not-found", 404));
    renderInApp(<NotificationsScreen />);
    const rows = within(await list()).getAllByRole("listitem");
    fireEvent.click(within(rows[0]!).getByRole("button", { name: "Mark as read" }));
    expect(await screen.findByText("We couldn't find that.")).toBeTruthy();
    expect(within(rows[0]!).getByText("Unread")).toBeTruthy();
  });

  it("loads older messages a page at a time", async () => {
    const [first, second, third] = notificationsBody().notifications;
    backend.on("GET /api/club/notifications", (call) =>
      call.query.get("cursor") === "page-2"
        ? { status: 200, body: notificationsBody({ notifications: [third], nextCursor: null }) }
        : { status: 200, body: notificationsBody({ notifications: [first, second], nextCursor: "page-2" }) },
    );
    renderInApp(<NotificationsScreen />);
    expect(within(await list()).getAllByRole("listitem")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Show older" }));

    await waitFor(async () => expect(within(await list()).getAllByRole("listitem")).toHaveLength(3));
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  });

  it("says when there's nothing yet", async () => {
    bell({ notifications: [], unread: 0 });
    renderInApp(<NotificationsScreen />);
    expect(await screen.findByText("No messages yet")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Mark all as read" })).toBeNull();
    expect(screen.queryByText("All read")).toBeNull();
  });

  it("shows a skeleton while loading", async () => {
    let release = () => {};
    backend.on(
      "GET /api/club/notifications",
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 200, body: notificationsBody() });
        }),
    );
    renderInApp(<NotificationsScreen />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/club/notifications")).toHaveLength(1));
    release();
    expect(await list()).toBeTruthy();
  });

  it("shows the problem, its trace id and a retry", async () => {
    backend.on("GET /api/club/notifications", problemReply("internal", 500));
    renderInApp(<NotificationsScreen />);
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();

    bell();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await list()).toBeTruthy();
  });

  it("speaks the reader's language", async () => {
    renderInApp(<NotificationsScreen />, "zh-CN");
    expect(await screen.findByRole("list", { name: "通知" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "标为已读" })).toHaveLength(2);
  });
});
