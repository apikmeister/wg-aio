// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useQuery } from "@tanstack/react-query";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DemoPanel } from "@/components/demo/demo-panel";
import { ResetDemo } from "@/components/demo/reset-demo";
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
  // Sat 12 Dec 2026, 08:00 MYT
  backend.on("GET /api/demo/clock", { status: 200, body: { now: "2026-12-12T00:00:00.000Z" } });
});

// any other screen's data, which has to be fetched again after the clock moves
let probeFetches = 0;
function Probe() {
  useQuery({ queryKey: ["club", "points"], queryFn: () => ++probeFetches, staleTime: Infinity });
  return null;
}

const openPanel = async () => {
  renderInApp(
    <>
      <DemoPanel rootOrigin="http://localhost:3000" />
      <Probe />
    </>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Demo Panel/ }));
  return screen.findByRole("region", { name: "Demo Panel" });
};

describe("the Demo Panel", () => {
  it("starts collapsed, showing only the Demo Clock", async () => {
    renderInApp(<DemoPanel rootOrigin="http://localhost:3000" />);
    const toggle = screen.getByRole("button", { name: /Demo Panel/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(await screen.findByText(/12 Dec 2026, 08:00/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "+1 day" })).toBeNull();
  });

  it("links the demo pages on the public site, whichever site it's on", async () => {
    const panel = await openPanel();
    const links = within(within(panel).getByRole("navigation", { name: "Demo" })).getAllByRole("link");
    expect(links.map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
      ["Demo Hub", "http://localhost:3000/demo"],
      ["Dev Inbox", "http://localhost:3000/demo/inbox"],
      ["Roadmap", "http://localhost:3000/demo/roadmap"],
      ["How it's built and run", "http://localhost:3000/demo/how-its-built"],
    ]);
  });

  it("moves the clock forward and shows the new time", async () => {
    backend.on("POST /api/demo/clock", { status: 200, body: { now: "2026-12-19T00:00:00.000Z" } });
    const panel = await openPanel();
    fireEvent.click(within(panel).getByRole("button", { name: "+7 days" }));

    expect(await within(panel).findByText(/Now .*19 Dec 2026, 08:00/)).toBeTruthy();
    expect(backend.callsTo("POST /api/demo/clock")[0]?.body).toEqual({ advance: "7d" });
    expect(router.refresh).toHaveBeenCalled();
  });

  it("clears every cached query once the clock has moved", async () => {
    backend.on("POST /api/demo/clock", { status: 200, body: { now: "2026-12-13T00:00:00.000Z" } });
    probeFetches = 0;
    const panel = await openPanel();
    await waitFor(() => expect(probeFetches).toBe(1));
    fireEvent.click(within(panel).getByRole("button", { name: "+1 day" }));

    await waitFor(() => expect(probeFetches).toBe(2));
    expect(within(panel).getByText(/Now .*13 Dec 2026, 08:00/)).toBeTruthy();
    expect(backend.callsTo("GET /api/demo/clock")).toHaveLength(1);
  });

  it("sets a time in Malaysia time", async () => {
    backend.on("POST /api/demo/clock", { status: 200, body: { now: "2026-12-12T12:30:00.000Z" } });
    const panel = await openPanel();
    fireEvent.change(within(panel).getByLabelText("Set time (MYT)"), { target: { value: "2026-12-12T20:30" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Set" }));

    await waitFor(() =>
      expect(backend.callsTo("POST /api/demo/clock")[0]?.body).toEqual({ setTo: "2026-12-12T20:30:00+08:00" }),
    );
    expect(await within(panel).findByText(/Now .*12 Dec 2026, 20:30/)).toBeTruthy();
  });

  it("shows the backend's refusal to go back in time", async () => {
    backend.on("POST /api/demo/clock", problemReply("clock-in-past", 400));
    const panel = await openPanel();
    fireEvent.change(within(panel).getByLabelText("Set time (MYT)"), { target: { value: "2026-12-01T08:00" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Set" }));

    expect(await within(panel).findByText(/That time is in the past/)).toBeTruthy();
    expect(within(panel).queryByText(/^Now /)).toBeNull();
  });

  it("shows a retry when the clock can't be read", async () => {
    backend.on("GET /api/demo/clock", problemReply("internal", 500));
    const panel = await openPanel();
    expect(await within(panel).findByText("Something went wrong on our side.")).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("Reset demo", () => {
  const confirm = async (word: string) => {
    renderInApp(<ResetDemo />);
    fireEvent.click(screen.getByRole("button", { name: "Reset demo…" }));
    fireEvent.change(screen.getByLabelText("Type RESET to confirm"), { target: { value: word } });
    return screen.getByRole("button", { name: "Reset now" });
  };

  it("needs the confirm word", async () => {
    const go = await confirm("reset please");
    expect(go.hasAttribute("disabled") || go.getAttribute("aria-disabled") === "true").toBe(true);
    fireEvent.click(go);
    await new Promise((r) => setTimeout(r, 50));
    expect(backend.callsTo("POST /api/demo/reset")).toHaveLength(0);
  });

  it("resets and lists the seed checks", async () => {
    backend.on("POST /api/demo/reset", {
      status: 200,
      body: {
        now: "2026-12-12T00:00:00.000Z",
        checks: [
          { name: "Ahmad starts at Gold with 3,460 Points", status: "passed" },
          { name: "Ahmad's Civic bill and online payment", status: "not-built-yet" },
        ],
      },
    });
    fireEvent.click(await confirm("RESET"));

    expect(await screen.findByText(/Reset\. The Demo Clock reads .*12 Dec 2026, 08:00/)).toBeTruthy();
    expect(backend.callsTo("POST /api/demo/reset")[0]?.body).toEqual({ confirm: "RESET" });
    const checks = screen.getByRole("list", { name: "Seed checks" });
    expect(within(checks).getByText(/Ahmad starts at Gold/).textContent).toMatch(/passed/);
    expect(within(checks).getByText(/Ahmad's Civic bill/).textContent).toMatch(/not built yet/);
    expect(router.refresh).toHaveBeenCalled();
  });

  it("names the seed check that failed", async () => {
    backend.on(
      "POST /api/demo/reset",
      problemReply("seed-check-failed", 500, { check: "Farah's Points stay frozen during her Refund Request" }),
    );
    fireEvent.click(await confirm("RESET"));
    expect(
      await screen.findByText(
        "Reset failed on the seed check “Farah's Points stay frozen during her Refund Request”. Nothing changed.",
      ),
    ).toBeTruthy();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("says when to try again after a recent reset", async () => {
    backend.on("POST /api/demo/reset", problemReply("too-many-requests", 429, { retryAfterSeconds: 12 }));
    fireEvent.click(await confirm("RESET"));
    expect(await screen.findByText("One reset per 30 seconds. Try again in 12s.")).toBeTruthy();
  });
});
