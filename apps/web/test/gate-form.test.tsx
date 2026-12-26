// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessGate } from "@/components/demo/access-gate";
import ms from "@/messages/ms.json";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/" }));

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
  vi.clearAllMocks();
});

const submit = (code: string) => {
  fireEvent.change(screen.getByLabelText("Access code"), { target: { value: code } });
  fireEvent.click(screen.getByRole("button", { name: "Enter" }));
};

describe("the gate form", () => {
  it("gives a wrong code the same answer every time", async () => {
    backend.on("POST /api/demo/enter", problemReply("unauthorized", 401));
    renderInApp(<AccessGate initialError={null} />);
    submit("first-wrong-code");
    expect(await screen.findByText("That code isn’t right.")).toBeTruthy();
    submit("second-wrong-code");
    await waitFor(() => expect(backend.callsTo("POST /api/demo/enter")).toHaveLength(2));
    expect(await screen.findByText("That code isn’t right.")).toBeTruthy();
    expect(backend.callsTo("POST /api/demo/enter")[1]?.body).toEqual({ code: "second-wrong-code" });
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("says it's private and who to ask, without naming whose demo it is", () => {
    renderInApp(<AccessGate initialError={null} />);
    expect(screen.getByText("This demo is private. Ask whoever sent you the link for the code.")).toBeTruthy();
    expect(screen.queryByText(/Wheelersgate|WG/)).toBeNull();
  });

  it("asks for the code when it's left empty, without sending anything", async () => {
    renderInApp(<AccessGate initialError={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Enter" }));
    expect(await screen.findByText("Enter the access code.")).toBeTruthy();
    expect(backend.callsTo("POST /api/demo/enter")).toHaveLength(0);
  });

  it("shows how long a lockout lasts", async () => {
    backend.on("POST /api/demo/enter", problemReply("locked", 429, { retryAfterSeconds: 1800 }));
    renderInApp(<AccessGate initialError={null} />);
    submit("yet-another-code");
    expect(await screen.findByText("Too many tries. Try again in 30 minutes.")).toBeTruthy();
  });

  it("shows why /enter sent the visitor back", () => {
    renderInApp(<AccessGate initialError={{ slug: "invalid-token" }} />);
    expect(screen.getByText(/This link is used or has expired/)).toBeTruthy();
  });

  it("reloads the page past the gate once the code is right", async () => {
    backend.on("POST /api/demo/enter", { status: 204 });
    renderInApp(<AccessGate initialError={null} />);
    submit("  the-right-code ");
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(backend.callsTo("POST /api/demo/enter")[0]?.body).toEqual({ code: "the-right-code" });
  });

  it.each([
    [
      "/book?size=L&services=premium_car_wash%2Chydro_sealant",
      "/book?size=L&services=premium_car_wash%2Chydro_sealant",
    ],
    ["/book?size=L&error=invalid-token", "/book?size=L"],
    ["/?error=locked&retry=1800", "/"],
  ])("opens %s as %s, without what the gate added", async (at, opened) => {
    window.history.replaceState(null, "", at);
    backend.on("POST /api/demo/enter", { status: 204 });
    renderInApp(<AccessGate initialError={null} />);
    submit("the-right-code");
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(opened));
    window.history.replaceState(null, "", "/");
  });

  it("speaks the visitor's language", () => {
    renderInApp(<AccessGate initialError={{ slug: "wrong-code" }} />, "ms");
    expect(screen.getByRole("heading").textContent).toBe(ms.gate.heading);
    expect(screen.getByText(ms.gate["wrong-code"])).toBeTruthy();
  });
});
