// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DevInbox } from "@/components/demo/dev-inbox";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { CUSTOMERS } from "./support/personas";
import { renderInApp } from "./support/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/demo/inbox" }));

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
  backend.on("GET /api/demo/personas", { status: 200, body: { personas: CUSTOMERS } });
});

let n = 0;
const message = (channel: "whatsapp" | "sms" | "email", body: string) => ({
  id: `0193b6c0-0000-7000-8000-${String(++n).padStart(12, "0")}`,
  channel,
  toCustomerId: CUSTOMERS[0].id,
  toLoginId: null,
  toAddress: channel === "email" ? "ahmad@example.test" : "+601100001001",
  language: "en",
  event: "booking.confirmed",
  body,
  sentAt: "2026-12-12T02:00:00.000Z",
});

describe("the Dev Inbox", () => {
  it("lists messages newest first and pages back through older ones", async () => {
    backend.on("GET /api/demo/dev-inbox", (call) =>
      call.query.get("cursor") === "older"
        ? { status: 200, body: { messages: [message("email", "Your receipt")], nextCursor: null } }
        : {
            status: 200,
            body: {
              messages: [message("whatsapp", "Your Booking is confirmed"), message("sms", "Your code is 424242")],
              nextCursor: "older",
            },
          },
    );
    renderInApp(<DevInbox />);

    const list = await screen.findByRole("list", { name: "Dev Inbox" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([expect.stringContaining("Your Booking is confirmed"), expect.stringContaining("Your code is 424242")]);
    expect(within(list).getAllByText("WhatsApp").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: "Load older messages" }));
    expect(await within(list).findByText("Your receipt")).toBeTruthy();
    expect(backend.callsTo("GET /api/demo/dev-inbox").at(-1)?.query.get("cursor")).toBe("older");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Load older messages" })).toBeNull());
  });

  it("filters by channel through the backend", async () => {
    backend.on("GET /api/demo/dev-inbox", { status: 200, body: { messages: [], nextCursor: null } });
    renderInApp(<DevInbox />);
    await screen.findByText("Nothing sent yet");

    fireEvent.click(screen.getByRole("radio", { name: "SMS" }));
    await waitFor(() => expect(backend.callsTo("GET /api/demo/dev-inbox").at(-1)?.query.get("channel")).toBe("sms"));
  });

  it("filters by any Customer's phone, typed in", async () => {
    backend.on("GET /api/demo/dev-inbox", { status: 200, body: { messages: [], nextCursor: null } });
    renderInApp(<DevInbox />);
    await screen.findByText("Nothing sent yet");

    const search = screen.getByRole("searchbox", { name: "Customer phone" });
    fireEvent.change(search, { target: { value: "011-0000 3001" } });
    fireEvent.keyDown(search, { key: "Enter" });
    await waitFor(() =>
      expect(backend.callsTo("GET /api/demo/dev-inbox").at(-1)?.query.get("phone")).toBe("+601100003001"),
    );
    expect(backend.callsTo("GET /api/demo/dev-inbox").at(-1)?.query.has("customerId")).toBe(false);
  });

  it("says when nothing has been sent", async () => {
    backend.on("GET /api/demo/dev-inbox", { status: 200, body: { messages: [], nextCursor: null } });
    renderInApp(<DevInbox />);
    expect(await screen.findByText("Nothing sent yet")).toBeTruthy();
  });

  it("shows a skeleton while loading", async () => {
    let release = () => {};
    backend.on(
      "GET /api/demo/dev-inbox",
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 200, body: { messages: [], nextCursor: null } });
        }),
    );
    renderInApp(<DevInbox />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/demo/dev-inbox")).toHaveLength(1));
    release();
    expect(await screen.findByText("Nothing sent yet")).toBeTruthy();
  });

  it("shows the problem, its trace id and a retry", async () => {
    backend.on("GET /api/demo/dev-inbox", problemReply("internal", 500));
    renderInApp(<DevInbox />);
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();

    backend.on("GET /api/demo/dev-inbox", { status: 200, body: { messages: [], nextCursor: null } });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Nothing sent yet")).toBeTruthy();
  });
});
