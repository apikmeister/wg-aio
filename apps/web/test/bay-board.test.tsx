// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardScreen } from "@/components/board/board-screen";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const BRANCH = "0193b6c0-0000-7000-8000-000000000901";
const OTHER_BRANCH = "0193b6c0-0000-7000-8000-000000000902";
const DATE = "2026-12-12";
const NEXT_DAY = "2026-12-13";

let n = 0;
const uuid = () => `0193b6c0-0000-7000-8000-${String(++n).padStart(12, "0")}`;
const at = (hhmm: string) => `${DATE}T${hhmm}:00+08:00`;

type Who = { id: string | null; name: string; phone: string | null };
type Vehicle = { make: string | null; model: string | null; plate: string | null };
const AHMAD: Who = { id: "0193b6c0-0000-7000-8000-00000000a001", name: "Ahmad Rizal", phone: "011-•••• 1001" };
const LIM: Who = { id: "0193b6c0-0000-7000-8000-00000000a002", name: "Lim Wei", phone: "011-•••• 1002" };

const booking = (from: string, to: string, plate: string, who: Who = LIM, status = "confirmed") => ({
  kind: "booking" as const,
  id: uuid(),
  start: at(from),
  end: at(to),
  vehicle: { make: "Perodua", model: "Axia", plate } as Vehicle,
  customer: who,
  status,
  services: [{ en: "Premium Car Wash" }],
  totalSen: 6000 as number | null,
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
  services: [{ en: "Polish" }, { en: "Ceramic Coating" }],
  totalSen: 150000 as number | null,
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
  view: "full" as "full" | "limited",
  pickDay: true,
  date: DATE,
  now: at("10:40"),
  hours,
  bays,
  queue: [],
});
const HOURS = { opensAt: "09:00", closesAt: "21:00" };
// a Detailer's board: the server leaves the prices out
const limited = (b: ReturnType<typeof board>) => ({
  ...b,
  view: "limited" as const,
  bays: b.bays.map((x) => ({ ...x, items: x.items.map((i) => ({ ...i, totalSen: null })) })),
});

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});
const branch = (id: string, code: string, en: string) => ({ id, code, name: { en, ms: `${en} (BM)` } });
const KD = branch(BRANCH, "KD", "Kota Damansara");
const SA = branch(OTHER_BRANCH, "SA", "Shah Alam");
const branches = (...list: ReturnType<typeof branch>[]) =>
  backend.on("GET /api/admin/branches", { status: 200, body: { branches: list } });

beforeEach(() => {
  backend.reset();
  router.push.mockReset();
  backend.on("GET /api/public/clock", { status: 200, body: { now: "2026-12-12T02:40:00.000Z" } });
  branches(KD);
});
afterEach(() => vi.unstubAllGlobals());

const show = (body: unknown) => backend.on("GET /api/admin/board", { status: 200, body });
const renderBoard = (asked: { branch?: string; date?: string } = {}) => renderInApp(<BoardScreen {...asked} />);
const boardCalls = () =>
  backend.callsTo("GET /api/admin/board").map((c) => `${c.query.get("branchId")} ${c.query.get("date")}`);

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

  it("puts the plate first, then the status in a short word, with a glyph and a key to the colours", async () => {
    show(
      board([
        bay("G1", "general", [
          booking("09:00", "10:00", "WA 1001 A"),
          job("10:00", "11:00", "WA 1002 A", null, "checked_in"),
          job("11:00", "12:00", "WA 1003 A", null, "in_progress"),
          job("12:00", "13:00", "WA 1004 A", null, "qc"),
          job("13:00", "14:00", "WA 1005 A", null, "ready"),
          job("14:00", "15:00", "WA 1006 A", null, "collected"),
          booking("15:00", "16:00", "WA 1007 A", LIM, "no_show"),
        ]),
      ]),
    );
    renderBoard();

    const card = (plate: string) => screen.findByRole("button", { name: new RegExp(plate) });
    // what follows the plate, up to the times on the next line
    const word = async (plate: string) => {
      const [before, after] = (await card(plate)).textContent!.split(plate);
      expect(before).toBe("");
      return after!.split(/\d{2}:\d{2}/)[0];
    };
    expect(await word("WA 1001 A")).toBe("");
    expect(await word("WA 1002 A")).toBe(" · In");
    expect(await word("WA 1003 A")).toBe("");
    expect(await word("WA 1004 A")).toBe(" · QC");
    expect(await word("WA 1005 A")).toBe(" · Ready");
    expect(await word("WA 1006 A")).toBe(" · Collected");
    expect(await word("WA 1007 A")).toBe(" · No-show");
    for (const plate of ["WA 1001 A", "WA 1003 A", "WA 1006 A"])
      expect((await card(plate)).querySelector("svg")).toBeTruthy();

    const key = screen.getByRole("list", { name: "Key" });
    expect(
      within(key)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Tentative", "Confirmed", "Checked in", "In progress", "QC", "Ready", "Collected", "No-show"]);
  });

  it("shows only the plate and a glyph on a card too narrow for more", async () => {
    show(
      board([
        bay("W1", "wash", [
          booking("10:00", "10:30", "VDK 2231"),
          job("10:30", "11:00", "WA 1002 A", null, "qc"),
          booking("11:00", "12:00", "WA 1003 A"),
        ]),
      ]),
    );
    renderBoard();

    expect((await screen.findByRole("button", { name: /VDK 2231/ })).textContent!.trim()).toBe("VDK 2231");
    expect(screen.getByRole("button", { name: /WA 1002 A/ }).textContent!.trim()).toBe("WA 1002 A");
    for (const plate of [/VDK 2231/, /WA 1002 A/])
      expect(screen.getByRole("button", { name: plate }).querySelector("svg")).toBeTruthy();
    // still named in full for a screen reader
    expect(screen.getByRole("button", { name: /WA 1002 A/ }).getAttribute("aria-label")).toMatch(/Lim Wei.*QC/);
    expect(screen.getByRole("button", { name: /WA 1003 A/ }).textContent).toContain("Lim Wei");
  });

  it("keeps the day to opening hours, showing an hour before it for work carried over from the day before", async () => {
    const carried = { ...job("09:00", "10:00", "WA 1234 B", null), start: "2026-12-11T16:00:00+08:00" };
    show(board([bay("G1", "general", [carried])]));
    renderBoard();

    const card = await screen.findByRole("button", { name: /WA 1234 B/ });
    expect(card.getAttribute("aria-label")).toMatch(/Fri 16:00–10:00/);
    const cell = card.closest<HTMLElement>('[role="gridcell"]')!;
    // the day starts an hour before opening, at 08:00, not at midnight: 780 minutes to 21:00
    expect(parseFloat(cell.style.left)).toBe(0);
    expect(parseFloat(cell.style.width)).toBeCloseTo((120 / 780) * 100, 3);
  });

  it("shows an hour past closing for work running long, not the whole night", async () => {
    show(board([bay("G1", "general", [job("20:00", "23:30", "WA 1234 B", "21:00")])]));
    renderBoard();

    const card = await screen.findByRole("button", { name: /WA 1234 B/ });
    expect(card.textContent).toContain("20:00–23:30");
    const cell = card.closest<HTMLElement>('[role="gridcell"]')!;
    // the day runs to 22:00 rather than to midnight: 780 minutes from 09:00
    expect(parseFloat(cell.style.left)).toBeCloseTo((660 / 780) * 100, 3);
    expect(parseFloat(cell.style.width)).toBeCloseTo((120 / 780) * 100, 3);
  });

  describe("the detail sheet", () => {
    it("shows what the server sent, with the phone left as it came", async () => {
      show(board([bay("G2", "general", [booking("10:00", "20:30", "WXY 8812", AHMAD)])]));
      renderBoard();

      fireEvent.click(await screen.findByRole("button", { name: /WXY 8812/ }));
      const sheet = await screen.findByRole("dialog", { name: /WXY 8812/ });
      expect(within(sheet).getByText("Ahmad Rizal")).toBeTruthy();
      expect(within(sheet).getByText("011-•••• 1001")).toBeTruthy();
      expect(within(sheet).getByText("10:00–20:30")).toBeTruthy();
      expect(within(sheet).getByText("G2")).toBeTruthy();
      expect(within(sheet).getByText("Confirmed")).toBeTruthy();
      expect(within(sheet).getByText("Premium Car Wash")).toBeTruthy();
      expect(within(sheet).getByText("Price list total")).toBeTruthy();
      expect(within(sheet).getByText("RM 60.00")).toBeTruthy();
      // the full number lives on the Customer, a tap away
      expect(
        within(sheet).getByRole("link", { name: "Open the Customer to call or WhatsApp" }).getAttribute("href"),
      ).toBe("/customers/0193b6c0-0000-7000-8000-00000000a001");
    });

    it("shows a Detailer only the first name and no phone, as the server sent it", async () => {
      show({
        ...limited(
          board([
            bay("G2", "general", [booking("10:00", "20:30", "WXY 8812", { id: null, name: "Ahmad", phone: null })]),
          ]),
        ),
        pickDay: false,
      });
      renderBoard();

      fireEvent.click(await screen.findByRole("button", { name: /WXY 8812/ }));
      const sheet = await screen.findByRole("dialog", { name: /WXY 8812/ });
      expect(within(sheet).getByText("Ahmad")).toBeTruthy();
      expect(within(sheet).queryByText("Phone")).toBeNull();
      expect(within(sheet).queryByText(/••••|011-/)).toBeNull();
      expect(within(sheet).getByText("Premium Car Wash")).toBeTruthy();
      expect(within(sheet).queryByText("Price list total")).toBeNull();
      expect(within(sheet).queryByText(/RM/)).toBeNull();
      expect(within(sheet).queryByRole("link", { name: /Open the Customer/ })).toBeNull();
    });

    it("says where an overrunning Job was booked to end", async () => {
      show(board([bay("G1", "general", [job("10:00", "14:00", "WA 1234 B", "13:00")])]));
      renderBoard();

      fireEvent.click(await screen.findByRole("button", { name: /WA 1234 B/ }));
      const sheet = await screen.findByRole("dialog", { name: /WA 1234 B/ });
      expect(within(sheet).getByText("Runs past 13:00, where its Booking ended")).toBeTruthy();
      expect(within(sheet).getByText("Polish and Ceramic Coating")).toBeTruthy();
      expect(within(sheet).getByText("RM 1,500.00")).toBeTruthy();
    });

    it("leaves the phone out of a limited view", async () => {
      show(limited(board([bay("G2", "general", [booking("10:00", "20:30", "WXY 8812", AHMAD)])])));
      renderBoard();

      fireEvent.click(await screen.findByRole("button", { name: /WXY 8812/ }));
      const sheet = await screen.findByRole("dialog", { name: /WXY 8812/ });
      expect(within(sheet).queryByText("Phone")).toBeNull();
    });

    it("names missing Vehicle details the same on the card and in the sheet", async () => {
      show(
        board([
          bay("G2", "general", [
            { ...booking("10:00", "12:00", "x"), vehicle: { make: null, model: null, plate: null } },
          ]),
        ]),
      );
      renderBoard();

      const card = await screen.findByRole("button", { name: /No Vehicle details/ });
      expect(card.textContent).toContain("No Vehicle details");
      fireEvent.click(card);
      expect(await screen.findByRole("dialog", { name: "No Vehicle details" })).toBeTruthy();
    });
  });

  describe("Branches and days", () => {
    it("shows no switcher to someone with one Branch", async () => {
      show(board([bay("G1", "general")]));
      renderBoard();

      expect(await screen.findByRole("grid")).toBeTruthy();
      expect(screen.getByText(/Kota Damansara/)).toBeTruthy();
      expect(screen.queryByRole("navigation", { name: "Branches" })).toBeNull();
      expect(boardCalls()).toEqual([`${BRANCH} ${DATE}`]);
      expect(backend.callsTo("GET /api/admin/dashboard")).toHaveLength(0);
    });

    it("lets someone with several Branches switch, starting on the one asked for", async () => {
      branches(KD, SA);
      show(board([bay("G1", "general")]));
      renderBoard({ branch: OTHER_BRANCH });

      const nav = await screen.findByRole("navigation", { name: "Branches" });
      const links = within(nav).getAllByRole("link");
      expect(links.map((l) => l.textContent)).toEqual(["Kota Damansara", "Shah Alam"]);
      expect(links[1]!.getAttribute("aria-current")).toBe("page");
      expect(links[0]!.getAttribute("href")).toBe(`/board?branch=${BRANCH}`);
      await screen.findByRole("grid");
      expect(boardCalls()).toEqual([`${OTHER_BRANCH} ${DATE}`]);
      expect(backend.callsTo("GET /api/admin/dashboard")).toHaveLength(0);
    });

    it("starts on the first Branch when the one asked for isn't in the list", async () => {
      branches(KD, SA);
      show(board([bay("G1", "general")]));
      renderBoard({ branch: "0193b6c0-0000-7000-8000-000000000999" });

      await screen.findByRole("grid");
      expect(boardCalls()).toEqual([`${BRANCH} ${DATE}`]);
    });

    it("moves through the days when the board allows it", async () => {
      backend.on("GET /api/admin/board", (call) => ({
        status: 200,
        body: { ...board([bay("G1", "general")]), date: call.query.get("date") },
      }));
      renderBoard({ date: NEXT_DAY });

      const days = await screen.findByRole("navigation", { name: "Day" });
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Bay board");
      expect(within(days).getByRole("link", { name: "Today" }).getAttribute("href")).toBe("/board");
      expect(within(days).getByRole("link", { name: "Next day" }).getAttribute("href")).toBe("/board?date=2026-12-14");
      const day = screen.getByLabelText("Go to a day");
      fireEvent.change(day, { target: { value: "0002-12-24" } });
      expect(router.push).not.toHaveBeenCalled();
      fireEvent.change(day, { target: { value: "2026-12-24" } });
      expect(router.push).toHaveBeenCalledWith("/board?date=2026-12-24");
      await waitFor(() => expect(boardCalls()).toContain(`${BRANCH} ${NEXT_DAY}`));
      expect(screen.getByText(/13 Dec 2026/)).toBeTruthy();
    });

    it("keeps to today, with no day picker, when the board says the day can't change", async () => {
      show({ ...board([bay("G1", "general")]), pickDay: false });
      renderBoard({ date: NEXT_DAY });

      expect(await screen.findByRole("grid")).toBeTruthy();
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Today’s board");
      expect(screen.queryByRole("navigation", { name: "Day" })).toBeNull();
      expect(boardCalls().every((c) => c === `${BRANCH} ${DATE}`)).toBe(true);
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

    it("says the day is closed and still shows work left on it", async () => {
      show(board([bay("G1", "general", [job("10:00", "12:00", "WA 1234 B", null)])], null));
      renderBoard();
      expect(await screen.findByText("Closed this day")).toBeTruthy();
      expect(screen.getByRole("grid")).toBeTruthy();
      expect(screen.getByRole("button", { name: /WA 1234 B/ })).toBeTruthy();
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
      expect(await screen.findByText("You don't have access to this")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    });

    it("says so when the Branches are refused", async () => {
      backend.on("GET /api/admin/branches", problemReply("forbidden", 403));
      renderBoard();
      expect(await screen.findByText("You don't have access to this")).toBeTruthy();
      expect(boardCalls()).toEqual([]);
    });

    it("shows the problem, not an empty board, when the Branches don't load", async () => {
      backend.on("GET /api/admin/branches", problemReply("internal", 500));
      renderBoard();
      expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
      expect(screen.getByText(/trace-0000/)).toBeTruthy();
      expect(screen.queryByText("No Branch to show yet")).toBeNull();

      branches(KD);
      show(board([bay("G2", "general")]));
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(await screen.findByRole("grid")).toBeTruthy();
    });
  });

  describe("finding a car", () => {
    const search = () => screen.findByRole("searchbox", { name: "Find a plate on this day" });

    it("opens the car whose plate has those letters, spaces or not", async () => {
      show(
        board([bay("G1", "general", [booking("10:00", "13:00", "WA 1234 B"), booking("13:00", "14:00", "VBB 77")])]),
      );
      renderBoard();
      fireEvent.change(await search(), { target: { value: "a12" } });
      const found = within(await screen.findByRole("list", { name: "Cars found" })).getAllByRole("button");
      expect(found.map((b) => b.textContent)).toEqual(["Perodua Axia WA 1234 BG1 · 10:00 · Confirmed"]);
      fireEvent.submit(screen.getByRole("search"));
      expect(await screen.findByRole("dialog", { name: /WA 1234 B/ })).toBeTruthy();
    });

    it("offers Check-in when the plate isn't on this day", async () => {
      show(board([bay("G1", "general", [booking("10:00", "13:00", "WA 1234 B")])]));
      renderBoard();
      fireEvent.change(await search(), { target: { value: "ZZZ 9" } });
      expect(screen.getByRole("status").textContent).toContain("No car with that plate on this day.");
      expect(screen.getByRole("link", { name: "Look in Check-in" }).getAttribute("href")).toBe(
        "/check-in?plate=ZZZ%209",
      );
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

    it("leaves the arrow-key hint off a touch screen", async () => {
      // a phone: no mouse or trackpad anywhere
      vi.stubGlobal("matchMedia", (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
      renderBoard();
      const grid = await screen.findByRole("grid", { name: "Bay board" });
      expect(grid.getAttribute("aria-describedby")).toBeNull();
      expect(screen.queryByText(/arrow keys/i)).toBeNull();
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

    it("opens Check-in, a new Booking and today with one key each, and only from the board", async () => {
      renderBoard();
      (await screen.findByRole("rowheader", { name: "G1, General Bay" })).focus();
      for (const key of ["c", "n", "t"]) press(key);
      expect(router.push.mock.calls.map(([href]) => href)).toEqual([
        `/check-in?branch=${BRANCH}`,
        `/bookings/new?branch=${BRANCH}`,
        `/board?branch=${BRANCH}`,
      ]);
      press("/");
      expect(focused()).toBe(screen.getByRole("searchbox"));
      press("n");
      expect(router.push).toHaveBeenCalledTimes(3);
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
