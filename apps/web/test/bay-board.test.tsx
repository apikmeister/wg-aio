// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BayBoard } from "@/components/board/bay-board";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const BRANCH = "0193b6c0-0000-7000-8000-000000000901";
const DATE = "2026-12-12";

let n = 0;
const uuid = () => `0193b6c0-0000-7000-8000-${String(++n).padStart(12, "0")}`;
const at = (hhmm: string) => `${DATE}T${hhmm}:00+08:00`;

type Who = { name: string; phone: string | null };
const AHMAD: Who = { name: "Ahmad Rizal", phone: "+60 11-•••• 1001" };
const LIM: Who = { name: "Lim Wei", phone: "+60 11-•••• 1002" };

const booking = (from: string, to: string, plate: string, who: Who = LIM, status = "confirmed") => ({
  kind: "booking" as const,
  id: uuid(),
  start: at(from),
  end: at(to),
  vehicle: { make: "Perodua", model: "Axia", plate },
  customer: who,
  status,
});

const job = (from: string, to: string, plate: string, bookedEnd: string | null, status = "in_progress") => ({
  kind: "job" as const,
  id: uuid(),
  start: at(from),
  end: at(to),
  vehicle: { make: "Honda", model: "HR-V", plate },
  customer: LIM,
  status,
  booking: bookedEnd ? { id: uuid(), end: at(bookedEnd) } : null,
});

type Item = ReturnType<typeof booking> | ReturnType<typeof job>;
const bay = (code: string, type: "wash" | "general" | "film", items: Item[] = [], active = true) => ({
  id: uuid(),
  code,
  type,
  active,
  items,
});

const board = (bays: ReturnType<typeof bay>[], hours: { opensAt: string; closesAt: string } | null = HOURS) => ({
  date: DATE,
  now: at("10:40"),
  hours,
  bays,
});
const HOURS = { opensAt: "09:00", closesAt: "21:00" };

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});
beforeEach(() => backend.reset());

const show = (body: unknown) => backend.on("GET /api/admin/board", { status: 200, body });
const renderBoard = () => renderInApp(<BayBoard branchId={BRANCH} date={DATE} />);

describe("the Bay board", () => {
  it("lays the day out with Bays down and Bookings and Jobs across by time", async () => {
    show(
      board([
        bay("W1", "wash"),
        bay("G1", "general", [booking("10:00", "13:00", "WA 1234 B"), booking("13:00", "16:30", "WB 5678 C")]),
      ]),
    );
    renderBoard();

    const grid = await screen.findByRole("grid", { name: /Bay board/ });
    const rows = within(grid).getAllByRole("row");
    expect(rows.map((r) => within(r).getByRole("rowheader").textContent)).toEqual([
      expect.stringContaining("W1"),
      expect.stringContaining("G1"),
    ]);
    expect(backend.callsTo("GET /api/admin/board")[0]?.query.get("branchId")).toBe(BRANCH);
    expect(backend.callsTo("GET /api/admin/board")[0]?.query.get("date")).toBe(DATE);

    const g1 = within(rows[1]!).getAllByRole("gridcell");
    expect(g1).toHaveLength(2);
    // 09:00–21:00 is 720 minutes: 10:00 is 60 in, 3 hours long
    expect(parseFloat(g1[0]!.style.left)).toBeCloseTo((60 / 720) * 100, 3);
    expect(parseFloat(g1[0]!.style.width)).toBeCloseTo((180 / 720) * 100, 3);
    expect(parseFloat(g1[1]!.style.left)).toBeCloseTo((240 / 720) * 100, 3);
    expect(within(g1[0]!).getByRole("button", { name: /WA 1234 B.*10:00.*13:00/ })).toBeTruthy();
  });

  it("hatches the part of a Job that runs past where its Booking ended", async () => {
    show(
      board([
        bay("G1", "general", [job("10:00", "14:00", "WA 1234 B", "13:00")]),
        bay("G2", "general", [job("10:00", "12:00", "WC 4321 D", "13:00")]),
        bay("F1", "film", [job("10:40", "12:10", "WD 2468 E", null)]),
      ]),
    );
    renderBoard();

    const late = await screen.findByRole("button", { name: /WA 1234 B/ });
    expect(late.getAttribute("aria-label")).toMatch(/Runs past 13:00/);
    const hatch = late.closest('[role="gridcell"]')!.querySelector<HTMLElement>("[data-overrun]");
    // 1 hour of a 4-hour Job
    expect(parseFloat(hatch!.style.width)).toBeCloseTo(25, 3);

    for (const plate of ["WC 4321 D", "WD 2468 E"]) {
      const onTime = screen.getByRole("button", { name: new RegExp(plate) });
      expect(onTime.getAttribute("aria-label")).not.toMatch(/Runs past/);
      expect(onTime.closest('[role="gridcell"]')!.querySelector("[data-overrun]")).toBeNull();
    }
  });

  it("stacks a no-show and the Walk-in that took its Bay instead of hiding either", async () => {
    show(
      board([
        bay("F1", "film", [
          booking("10:00", "13:30", "WE 1357 F", LIM, "no_show"),
          job("10:40", "12:10", "WD 2468 E", null, "checked_in"),
        ]),
      ]),
    );
    renderBoard();

    const noShow = await screen.findByRole("button", { name: /Booking: .*WE 1357 F.*No-show/ });
    const walkIn = screen.getByRole("button", { name: /Walk-in: .*WD 2468 E.*Checked in/ });
    const [a, b] = [noShow, walkIn].map((el) => el.closest<HTMLElement>('[role="gridcell"]')!);
    expect(a!.style.top).not.toBe(b!.style.top);
    expect(parseFloat(a!.style.height)).toBeGreaterThan(0);
    expect(parseFloat(b!.style.height)).toBeGreaterThan(0);
  });

  it("names each Bay and marks one that is out of use", async () => {
    show(board([bay("G1", "general"), bay("F2", "film", [booking("14:00", "16:00", "WF 9753 G")], false)]));
    renderBoard();

    expect(await screen.findByRole("rowheader", { name: "G1, General Bay" })).toBeTruthy();
    const inactive = screen.getByRole("rowheader", { name: "F2, Film Bay, inactive" });
    expect(inactive.textContent).toContain("Inactive");
    expect(screen.getByRole("button", { name: /WF 9753 G/ })).toBeTruthy();
  });

  describe("the detail sheet", () => {
    it("shows what the server sent, with the phone left as it came", async () => {
      show(board([bay("G2", "general", [booking("10:00", "20:30", "WXY 8812", AHMAD)])]));
      renderBoard();

      fireEvent.click(await screen.findByRole("button", { name: /WXY 8812/ }));
      const sheet = await screen.findByRole("dialog", { name: /WXY 8812/ });
      expect(within(sheet).getByText("Ahmad Rizal")).toBeTruthy();
      expect(within(sheet).getByText("+60 11-•••• 1001")).toBeTruthy();
      expect(within(sheet).getByText("10:00–20:30")).toBeTruthy();
      expect(within(sheet).getByText("G2")).toBeTruthy();
      expect(within(sheet).getByText("Confirmed")).toBeTruthy();
    });

    it("shows a Detailer only the first name and no phone, as the server sent it", async () => {
      show(board([bay("G2", "general", [booking("10:00", "20:30", "WXY 8812", { name: "Ahmad", phone: null })])]));
      renderBoard();

      fireEvent.click(await screen.findByRole("button", { name: /WXY 8812/ }));
      const sheet = await screen.findByRole("dialog", { name: /WXY 8812/ });
      expect(within(sheet).getByText("Ahmad")).toBeTruthy();
      expect(within(sheet).queryByText("Phone")).toBeNull();
      expect(within(sheet).queryByText(/\+60/)).toBeNull();
    });

    it("says where an overrunning Job was booked to end", async () => {
      show(board([bay("G1", "general", [job("10:00", "14:00", "WA 1234 B", "13:00")])]));
      renderBoard();

      fireEvent.click(await screen.findByRole("button", { name: /WA 1234 B/ }));
      const sheet = await screen.findByRole("dialog", { name: /WA 1234 B/ });
      expect(within(sheet).getByText("Runs past 13:00, where its Booking ended")).toBeTruthy();
    });
  });

  describe("states", () => {
    it("shows a board-shaped skeleton while loading", async () => {
      let release = () => {};
      backend.on(
        "GET /api/admin/board",
        () =>
          new Promise((resolve) => {
            release = () => resolve({ status: 200, body: board([bay("G2", "general")]) });
          }),
      );
      renderBoard();
      expect(screen.getByRole("status", { name: "Loading the board" })).toBeTruthy();
      await waitFor(() => expect(backend.callsTo("GET /api/admin/board")).toHaveLength(1));
      release();
      expect(await screen.findByRole("grid")).toBeTruthy();
      expect(screen.queryByRole("status", { name: "Loading the board" })).toBeNull();
    });

    it("shows the problem, its trace id and a retry", async () => {
      backend.on("GET /api/admin/board", problemReply("internal", 500));
      renderBoard();
      expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
      expect(screen.getByText(/trace-0000/)).toBeTruthy();

      show(board([bay("G2", "general")]));
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(await screen.findByRole("grid")).toBeTruthy();
    });

    it("says when nothing is on for the day, and still shows the Bays", async () => {
      show(board([bay("G1", "general"), bay("G2", "general")]));
      renderBoard();
      expect(await screen.findByText("Nothing booked for this day")).toBeTruthy();
      expect(screen.getAllByRole("rowheader")).toHaveLength(2);
    });

    it("says when the Branch is closed for the day", async () => {
      show(board([bay("G1", "general")], null));
      renderBoard();
      expect(await screen.findByText("Closed this day")).toBeTruthy();
      expect(screen.queryByRole("grid")).toBeNull();
    });

    it("says when the Branch has no Bays", async () => {
      show(board([]));
      renderBoard();
      expect(await screen.findByText("No Bays at this Branch yet")).toBeTruthy();
      expect(screen.queryByRole("grid")).toBeNull();
    });

    it("says so when the board is refused", async () => {
      backend.on("GET /api/admin/board", problemReply("forbidden", 403));
      renderBoard();
      expect(await screen.findByText("You can't do that here.")).toBeTruthy();
    });
  });

  describe("keyboard and screen reader", () => {
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    const focused = () => document.activeElement;

    beforeEach(() =>
      show(
        board([
          bay("G1", "general", [booking("10:00", "13:00", "WA 1234 B"), booking("13:00", "16:30", "WB 5678 C")]),
          bay("G2", "general", [booking("12:30", "20:30", "WXY 8812", AHMAD)]),
          bay("W1", "wash"),
        ]),
      ),
    );

    it("is one grid with a row per Bay, a named header and named work", async () => {
      renderBoard();
      const grid = await screen.findByRole("grid", { name: "Bay board", description: /arrow keys/i });
      const rows = within(grid).getAllByRole("row");
      expect(rows).toHaveLength(3);
      expect(within(rows[0]!).getByRole("rowheader", { name: "G1, General Bay" })).toBeTruthy();
      const cells = within(rows[0]!).getAllByRole("gridcell");
      expect(within(cells[0]!).getByRole("button", { name: /^Booking: Perodua Axia WA 1234 B, Lim Wei/ })).toBeTruthy();
    });

    it("gives the board a single Tab stop that follows the arrow keys", async () => {
      renderBoard();
      const g1 = await screen.findByRole("rowheader", { name: "G1, General Bay" });
      const stops = () =>
        [...screen.getByRole("grid").querySelectorAll<HTMLElement>("[tabindex]")].filter((el) => el.tabIndex === 0);
      expect(stops()).toEqual([g1]);

      g1.focus();
      press("ArrowRight");
      expect(stops()).toEqual([screen.getByRole("button", { name: /WA 1234 B/ })]);
    });

    it("moves along a Bay with Left, Right, Home and End", async () => {
      renderBoard();
      const g1 = await screen.findByRole("rowheader", { name: "G1, General Bay" });
      g1.focus();

      press("ArrowRight");
      expect(focused()).toBe(screen.getByRole("button", { name: /WA 1234 B/ }));
      press("ArrowRight");
      expect(focused()).toBe(screen.getByRole("button", { name: /WB 5678 C/ }));
      press("ArrowRight");
      expect(focused()).toBe(screen.getByRole("button", { name: /WB 5678 C/ }));
      press("Home");
      expect(focused()).toBe(g1);
      press("End");
      expect(focused()).toBe(screen.getByRole("button", { name: /WB 5678 C/ }));
      press("ArrowLeft");
      press("ArrowLeft");
      expect(focused()).toBe(g1);
    });

    it("moves between Bays with Up and Down, to the work nearest in time", async () => {
      renderBoard();
      const g1 = await screen.findByRole("rowheader", { name: "G1, General Bay" });
      g1.focus();

      press("ArrowDown");
      expect(focused()).toBe(screen.getByRole("rowheader", { name: "G2, General Bay" }));
      press("ArrowUp");
      press("End");
      press("ArrowDown");
      expect(focused()).toBe(screen.getByRole("button", { name: /WXY 8812/ }));
      press("ArrowDown");
      expect(focused()).toBe(screen.getByRole("rowheader", { name: "W1, Wash Bay" }));
      press("ArrowDown");
      expect(focused()).toBe(screen.getByRole("rowheader", { name: "W1, Wash Bay" }));
    });
  });

  describe("polling", () => {
    afterEach(() => {
      vi.useRealTimers();
      setVisibility("visible");
    });

    it("shows a Booking made elsewhere within 3 seconds", async () => {
      const g2 = bay("G2", "general");
      show(board([g2]));
      vi.useFakeTimers({ shouldAdvanceTime: true });
      renderBoard();
      await screen.findByRole("rowheader", { name: /G2/ });
      expect(screen.queryByRole("button", { name: /WXY 8812/ })).toBeNull();

      show(board([{ ...g2, items: [booking("10:00", "20:30", "WXY 8812", AHMAD, "tentative")] }]));
      await vi.advanceTimersByTimeAsync(3000);
      expect(await screen.findByRole("button", { name: /WXY 8812.*10:00.*20:30/ })).toBeTruthy();
    });

    it("keeps the last board on screen when a poll fails", async () => {
      show(board([bay("G2", "general", [booking("10:00", "20:30", "WXY 8812", AHMAD)])]));
      vi.useFakeTimers({ shouldAdvanceTime: true });
      renderBoard();
      await screen.findByRole("button", { name: /WXY 8812/ });

      backend.on("GET /api/admin/board", problemReply("internal", 500));
      await vi.advanceTimersByTimeAsync(3000);
      expect(await screen.findByText(/Couldn’t refresh the board/)).toBeTruthy();
      expect(screen.getByRole("button", { name: /WXY 8812/ })).toBeTruthy();
    });

    it("stops asking while the tab is hidden", async () => {
      show(board([bay("G2", "general")]));
      vi.useFakeTimers({ shouldAdvanceTime: true });
      renderBoard();
      await screen.findByRole("rowheader", { name: /G2/ });
      const before = backend.callsTo("GET /api/admin/board").length;

      setVisibility("hidden");
      await vi.advanceTimersByTimeAsync(10_000);
      expect(backend.callsTo("GET /api/admin/board")).toHaveLength(before);
    });
  });
});

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}
