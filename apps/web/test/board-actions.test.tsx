// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardScreen } from "@/components/board/board-screen";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const BRANCH = "0193b6c0-0000-7000-8000-000000000901";
const DATE = "2026-12-12";
const at = (hhmm: string) => `${DATE}T${hhmm}:00+08:00`;

let n = 100;
const uuid = () => `0193b6c0-0000-7000-8000-${String(++n).padStart(12, "0")}`;

const WHO = { name: "Lim Wei", phone: "011-•••• 1005" };
const vehicle = (make: string, model: string, plate: string) => ({ make, model, plate });

const booking = (from: string, to: string, v: ReturnType<typeof vehicle>, over: Record<string, unknown> = {}) => ({
  kind: "booking" as const,
  id: uuid(),
  start: at(from),
  end: at(to),
  vehicle: v,
  customer: WHO,
  clash: false,
  status: "confirmed",
  suggestedMove: null as { bayId: string; start: string } | null,
  bayType: "general",
  canCheckIn: false,
  services: [{ en: "Premium Car Wash" }],
  totalSen: 6000 as number | null,
  ...over,
});

const job = (from: string, to: string, v: ReturnType<typeof vehicle>, over: Record<string, unknown> = {}) => ({
  kind: "job" as const,
  id: uuid(),
  start: at(from),
  end: at(to),
  vehicle: v,
  customer: WHO,
  clash: false,
  status: "in_progress",
  booking: { id: uuid(), end: at(to) },
  agreedWork: "agreed",
  detailer: { id: uuid(), name: "Wei Jie" },
  services: [{ en: "Polish" }],
  totalSen: 45000 as number | null,
  ...over,
});

type Item = ReturnType<typeof booking> | ReturnType<typeof job>;
const bay = (code: string, type: "wash" | "general" | "film", items: Item[] = []) => ({
  id: uuid(),
  code,
  type,
  active: true,
  items,
});

const AXIA = vehicle("Perodua", "Axia", "BPP 7350");
const CX5 = vehicle("Mazda", "CX-5", "VCX 5520");
const VIOS = vehicle("Toyota", "Vios", "WTV 1818");
const HRV = vehicle("Honda", "HR-V 1.8 V", "VHR 5061");
const BEZZA = vehicle("Perodua", "Bezza 1.3 AV", "VBZ 3302");

type Queued = {
  id: string;
  position: number;
  vehicle: ReturnType<typeof vehicle>;
  customer: typeof WHO;
  bayType: "wash" | "general" | "film";
  durationMin: number;
  estimatedStart: string | null;
};
const queued = (position: number, v: ReturnType<typeof vehicle>, over: Partial<Queued> = {}): Queued => ({
  id: uuid(),
  position,
  vehicle: v,
  customer: WHO,
  bayType: "general",
  durationMin: 90,
  estimatedStart: at("12:10"),
  ...over,
});

// the Cheras morning at 10:40, before anything is done about it
function story() {
  const axia = job("10:00", "13:00", AXIA);
  const cx5 = booking("13:00", "16:30", CX5);
  const vios = booking("10:00", "13:30", VIOS, { status: "no_show" });
  const g1 = bay("G1", "general", [axia, cx5]);
  const g2 = bay("G2", "general");
  const f1 = bay("F1", "film", [vios]);
  const w2 = bay("W2", "wash");
  const hrv = queued(1, HRV);
  const bezza = queued(2, BEZZA, { bayType: "wash", durationMin: 60, estimatedStart: at("11:00") });
  return { axia, cx5, vios, g1, g2, f1, w2, hrv, bezza, bays: [w2, g1, g2, f1], queue: [hrv, bezza] };
}

const boardOf = (bays: ReturnType<typeof bay>[], queue: Queued[] = [], over: Record<string, unknown> = {}) => ({
  view: "full" as "full" | "limited",
  pickDay: true,
  date: DATE,
  now: at("10:40"),
  hours: { opensAt: "10:00", closesAt: "21:00" },
  // a Detailer's board comes without prices
  bays:
    over.view === "limited" ? bays.map((b) => ({ ...b, items: b.items.map((i) => ({ ...i, totalSen: null })) })) : bays,
  queue,
  ...over,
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

beforeEach(() => {
  backend.reset();
  backend.on("GET /api/public/clock", { status: 200, body: { now: "2026-12-12T02:40:00.000Z" } });
  backend.on("GET /api/admin/branches", {
    status: 200,
    body: { branches: [{ id: BRANCH, code: "chr", name: { en: "Cheras" }, doesFilm: true }] },
  });
});

const show = (body: unknown) => backend.on("GET /api/admin/board", { status: 200, body });
const renderBoard = () => renderInApp(<BoardScreen />);
const card = (plate: string) => screen.findByRole("button", { name: new RegExp(plate) });

async function openSheet(plate: string) {
  fireEvent.click(await card(plate));
  return screen.findByRole("dialog", { name: new RegExp(plate) });
}

const notice = () => screen.findByRole("status", { name: "What just happened" });
const problemNotice = () => screen.findByRole("alert");

// enough of the browser's DataTransfer for a drag inside the page
class FakeDataTransfer {
  private data = new Map<string, string>();
  dropEffect = "none";
  effectAllowed = "all";
  items = {
    add: (value: string, type: string) => void this.data.set(type, value),
    [Symbol.iterator]: () => [...this.data.keys()].map((type) => ({ kind: "string", type }))[Symbol.iterator](),
  };
  get types() {
    return [...this.data.keys()];
  }
  getData(type: string) {
    return this.data.get(type) ?? "";
  }
  setData(type: string, value: string) {
    this.data.set(type, value);
  }
  clearData() {
    this.data.clear();
  }
  setDragImage() {}
}

async function drag(plate: string, target: string) {
  const dataTransfer = new FakeDataTransfer();
  fireEvent.dragStart(await card(plate), { dataTransfer });
  const slot = await waitFor(() => {
    const el = document.querySelector<HTMLElement>(`[data-drop="${target}"]`);
    if (!el) throw new Error(`no drop slot ${target}`);
    return el;
  });
  fireEvent.dragEnter(slot, { dataTransfer });
  fireEvent.dragOver(slot, { dataTransfer });
  await act(async () => {
    fireEvent.drop(slot, { dataTransfer });
  });
  fireEvent.dragEnd(await card(plate), { dataTransfer });
}

// jsdom has no DragEvent, and the grab point matters here
function dragEvent(type: string, clientX: number, dataTransfer: FakeDataTransfer) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX });
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  return event;
}

// how many Bay times a picked-up card could be dropped on
async function dropTargetsWhileDragging(plate: string) {
  await waitFor(() => expect(document.querySelectorAll("[data-drop]")).toHaveLength(0));
  const dataTransfer = new FakeDataTransfer();
  fireEvent.dragStart(await card(plate), { dataTransfer });
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  const targets = document.querySelectorAll("[data-drop]").length;
  fireEvent.dragEnd(await card(plate), { dataTransfer });
  return targets;
}

const moved = (id: string, bayId: string, bayCode: string, from: string, to: string) => ({
  status: 200,
  body: { id, bayId, bayCode, start: at(from), end: at(to) },
});

describe("moving a Booking on the board", { timeout: 20_000 }, () => {
  it("drags a Booking to another Bay and time, and says where it went", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    backend.on("PATCH /api/admin/bookings/{id}/bay-time", moved(s.cx5.id, s.f1.id, "F1", "13:00", "16:30"));
    renderBoard();

    await drag("VCX 5520", "F1 13:00");

    await waitFor(() => expect(backend.callsTo("PATCH /api/admin/bookings/{id}/bay-time")).toHaveLength(1));
    const [call] = backend.callsTo("PATCH /api/admin/bookings/{id}/bay-time");
    expect(call!.path).toBe(`/api/admin/bookings/${s.cx5.id}/bay-time`);
    expect(call!.body).toEqual({ bayId: s.f1.id, start: at("13:00") });
    expect((await notice()).textContent).toContain("Moved Mazda CX-5 VCX 5520 to F1, 13:00–16:30.");
    // the board asks again rather than moving the card itself
    await waitFor(() => expect(backend.callsTo("GET /api/admin/board").length).toBeGreaterThan(1));
  });

  it("undoes a move by sending the Booking back to the Bay and time it came from", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    backend.on("PATCH /api/admin/bookings/{id}/bay-time", moved(s.cx5.id, s.f1.id, "F1", "14:00", "17:30"));
    renderBoard();

    await drag("VCX 5520", "F1 14:00");
    const done = await notice();
    expect(done.textContent).toContain("to F1, 14:00–17:30");

    backend.on("PATCH /api/admin/bookings/{id}/bay-time", moved(s.cx5.id, s.g1.id, "G1", "13:00", "16:30"));
    fireEvent.click(within(done).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(backend.callsTo("PATCH /api/admin/bookings/{id}/bay-time")).toHaveLength(2));
    const back = backend.callsTo("PATCH /api/admin/bookings/{id}/bay-time")[1]!;
    expect(back.path).toBe(`/api/admin/bookings/${s.cx5.id}/bay-time`);
    expect(back.body).toEqual({ bayId: s.g1.id, start: s.cx5.start });

    await waitFor(async () => expect((await notice()).textContent).toContain("to G1, 13:00–16:30"));
    expect(within(await notice()).queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("offers the server's next free times on that Bay when someone just took it, one click each", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    // as the server writes them
    const offered = ["2026-12-12T05:30:00.000Z", "2026-12-12T06:00:00.000Z"];
    backend.on("PATCH /api/admin/bookings/{id}/bay-time", problemReply("just-taken", 409, { nextStarts: offered }));
    renderBoard();

    await drag("VCX 5520", "F1 13:00");

    const alert = await problemNotice();
    expect(alert.textContent).toContain("Someone just took that Bay time.");
    expect(alert.textContent).toContain("trace-0000");
    expect(within(alert).getByRole("button", { name: "Move to F1 at 14:00" })).toBeTruthy();
    backend.on("PATCH /api/admin/bookings/{id}/bay-time", moved(s.cx5.id, s.f1.id, "F1", "13:30", "17:00"));
    fireEvent.click(within(alert).getByRole("button", { name: "Move to F1 at 13:30" }));
    expect((await notice()).textContent).toContain("to F1, 13:30–17:00");
    expect(within(await notice()).queryByRole("button", { name: "Undo" })).toBeNull();
    expect(backend.callsTo("PATCH /api/admin/bookings/{id}/bay-time")[1]!.body).toEqual({
      bayId: s.f1.id,
      start: offered[0],
    });
  });

  it("moves from the detail sheet with the keyboard, choosing the Bay and the start", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    backend.on("PATCH /api/admin/bookings/{id}/bay-time", moved(s.cx5.id, s.g2.id, "G2", "14:00", "17:30"));
    renderBoard();

    const sheet = await openSheet("VCX 5520");
    // folded away until asked for
    expect(within(sheet).queryByRole("form", { name: "Move" })).toBeNull();
    const toggle = within(sheet).getByRole("button", { name: "Move…" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const form = within(sheet).getByRole("form", { name: "Move" });
    const bays = within(form).getByRole("radiogroup", { name: "Bay" });
    expect(within(bays).getByRole("radio", { name: "G1, General Bay" })).toHaveProperty("checked", true);
    fireEvent.click(within(bays).getByRole("radio", { name: "G2, General Bay" }));
    const starts = within(form).getByRole("radiogroup", { name: "Start" });
    expect(within(starts).getByRole("radio", { name: "13:00" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(within(starts).getByRole("radio", { name: "14:00" }));
    fireEvent.click(within(form).getByRole("button", { name: "Move" }));

    expect((await notice()).textContent).toContain("to G2, 14:00–17:30");
    expect(within(await notice()).getByRole("button", { name: "Undo" })).toBeTruthy();
    expect(backend.callsTo("PATCH /api/admin/bookings/{id}/bay-time")[0]!.body).toEqual({
      bayId: s.g2.id,
      start: at("14:00"),
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens a Booking's own page from its sheet, but not a Job's", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    renderBoard();
    expect((await screen.findByRole("link", { name: "New Booking" })).getAttribute("href")).toBe(
      `/bookings/new?branch=${BRANCH}`,
    );

    for (const [plate, id] of [
      ["VCX 5520", s.cx5.id],
      ["WTV 1818", s.vios.id],
    ] as const) {
      const sheet = await openSheet(plate);
      expect(within(sheet).getByRole("link", { name: "Open Booking" }).getAttribute("href")).toBe(`/bookings/${id}`);
      fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
    const job = await openSheet("BPP 7350");
    expect(within(job).queryByRole("link", { name: "Open Booking" })).toBeNull();
  });

  it("phrases each refusal in the user's language", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    renderInApp(<BoardScreen />, "ms");
    for (const [slug, status] of [
      ["bay-unsuitable", 422],
      ["booking-not-movable", 409],
      ["start-not-offered", 422],
    ] as const) {
      backend.on("PATCH /api/admin/bookings/{id}/bay-time", problemReply(slug, status));
      await drag("VCX 5520", "G2 13:00");
      const alert = await problemNotice();
      expect(alert.textContent).not.toMatch(/Something went wrong|Ada masalah/);
      expect(alert.textContent).toBeTruthy();
    }
  });

  it("starts a dragged Booking where the card's own left edge lands, wherever it was grabbed", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    backend.on("PATCH /api/admin/bookings/{id}/bay-time", moved(s.cx5.id, s.g2.id, "G2", "14:00", "17:30"));
    renderBoard();
    const picked = await card("VCX 5520");
    // a 3 h 30 min card, 210px wide, grabbed 70px in: an hour and ten minutes
    picked.getBoundingClientRect = () => ({ left: 300, width: 210 }) as DOMRect;
    const dataTransfer = new FakeDataTransfer();
    fireEvent(picked, dragEvent("dragstart", 370, dataTransfer));
    const slot = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-drop="G2 15:00"]');
      if (!el) throw new Error("no drop slot");
      return el;
    });
    fireEvent.dragEnter(slot, { dataTransfer });
    fireEvent.dragOver(slot, { dataTransfer });
    expect(await within(slot).findByText(/14:00–17:30/)).toBeTruthy();
    await act(async () => {
      fireEvent.drop(slot, { dataTransfer });
    });
    await waitFor(() =>
      expect(backend.callsTo("PATCH /api/admin/bookings/{id}/bay-time")[0]?.body).toEqual({
        bayId: s.g2.id,
        start: at("14:00"),
      }),
    );
  });

  it("takes no drop on a Bay that can't do the work, and says why a time is no good", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    renderBoard();
    const dataTransfer = new FakeDataTransfer();
    fireEvent.dragStart(await card("VCX 5520"), { dataTransfer });
    const over = async (target: string) => {
      const slot = await waitFor(() => {
        const el = document.querySelector<HTMLElement>(`[data-drop="${target}"]`);
        if (!el) throw new Error(`no drop slot ${target}`);
        return el;
      });
      fireEvent.dragEnter(slot, { dataTransfer });
      fireEvent.dragOver(slot, { dataTransfer });
      return slot;
    };
    expect(await within(await over("G1 11:00")).findByText("Bay is taken")).toBeTruthy();
    expect(await within(await over("G2 10:00")).findByText("Already past")).toBeTruthy();
    expect(await within(await over("G2 18:00")).findByText("Finishes after closing")).toBeTruthy();
    expect(document.querySelector('[data-drop^="W2"]')).toBeNull();
    expect(screen.getByText("Can't take this work")).toBeTruthy();
  });

  it("only lets the Move form pick a Bay and a start that would be taken", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    renderBoard();
    const sheet = await openSheet("VCX 5520");
    fireEvent.click(within(sheet).getByRole("button", { name: "Move…" }));
    const form = within(sheet).getByRole("form", { name: "Move" });
    expect(within(form).getByRole("radio", { name: /^W2, Wash Bay · Can't take this work/ })).toHaveProperty(
      "disabled",
      true,
    );
    const start = (time: string) => within(form).getByRole("radio", { name: time }) as HTMLButtonElement;
    // before now, on top of the Axia, its own start, and past closing
    expect(["10:30", "12:00", "13:00", "17:30", "18:00"].map((time) => start(time).disabled)).toEqual([
      true,
      true,
      false,
      false,
      true,
    ]);
  });

  it("drags only Bookings still waiting, never a no-show or a Job", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    renderBoard();
    expect(await dropTargetsWhileDragging("VCX 5520")).toBeGreaterThan(0);
    expect(await dropTargetsWhileDragging("WTV 1818")).toBe(0);
    expect(await dropTargetsWhileDragging("BPP 7350")).toBe(0);
  });
});

describe("extending a Job", { timeout: 20_000 }, () => {
  it("adds 30-minute steps from the card's sheet and says which Booking moved where", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    backend.on("POST /api/admin/jobs/{id}/extend", {
      status: 200,
      body: {
        jobId: s.axia.id,
        end: at("14:00"),
        moved: [{ bookingId: s.cx5.id, bayId: s.f1.id, bayCode: "F1" }],
        clash: null,
      },
    });
    renderBoard();

    const sheet = await openSheet("BPP 7350");
    const form = within(sheet).getByRole("form", { name: "Extend" });
    expect(within(form).getByRole("button", { name: "Extend by 30 min" })).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Add 30 minutes" }));
    fireEvent.click(within(form).getByRole("button", { name: "Extend by 1 h" }));

    const done = await notice();
    expect(done.textContent).toContain("Perodua Axia BPP 7350 now runs to 14:00.");
    expect(done.textContent).toContain("Mazda CX-5 VCX 5520 moved to F1 at the same time. Its Customer was told.");
    const [call] = backend.callsTo("POST /api/admin/jobs/{id}/extend");
    expect(call!.path).toBe(`/api/admin/jobs/${s.axia.id}/extend`);
    expect(call!.body).toEqual({ steps: 2 });
  });

  it("says when no Bay could take the Booking in the way, so both are flagged", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    backend.on("POST /api/admin/jobs/{id}/extend", {
      status: 200,
      body: { jobId: s.axia.id, end: at("13:00"), moved: [], clash: { bookingId: s.cx5.id } },
    });
    renderBoard();

    const sheet = await openSheet("BPP 7350");
    fireEvent.click(within(sheet).getByRole("button", { name: "Extend by 30 min" }));
    expect((await notice()).textContent).toContain(
      "No Bay could take Mazda CX-5 VCX 5520, so this Job stops at 13:00. Both are flagged red, and its Customer was sent a delay notice.",
    );
  });

  it("shows the refusal when the Bay time keeps being taken or the Job has moved on", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    renderBoard();
    for (const [slug, words] of [
      ["bay-time-clash", "Someone else has that Bay time now."],
      ["job-not-in-progress", "This Job isn't In Progress any more."],
    ] as const) {
      backend.on(
        "POST /api/admin/jobs/{id}/extend",
        problemReply(slug, 409, { clash: { bookingId: null, jobId: null } }),
      );
      const sheet = await openSheet("BPP 7350");
      fireEvent.click(within(sheet).getByRole("button", { name: "Extend by 30 min" }));
      await waitFor(async () => expect((await problemNotice()).textContent).toContain(words));
    }
  });

  it("leaves the longest extension to the server", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    backend.on("POST /api/admin/jobs/{id}/extend", problemReply("validation", 400));
    renderBoard();

    const sheet = await openSheet("BPP 7350");
    const more = within(sheet).getByRole("button", { name: "Add 30 minutes" });
    for (let i = 0; i < 16; i++) fireEvent.click(more);
    fireEvent.click(within(sheet).getByRole("button", { name: "Extend by 8 h 30 min" }));
    expect((await problemNotice()).textContent).toContain("Check the highlighted details.");
    expect(backend.callsTo("POST /api/admin/jobs/{id}/extend")[0]!.body).toEqual({ steps: 17 });
  });

  it("only offers Extend on a Job In Progress", async () => {
    const s = story();
    const done = job("10:00", "10:30", vehicle("Perodua", "Myvi", "VDK 2231"), { status: "qc" });
    show(boardOf([...s.bays, bay("W1", "wash", [done])], s.queue));
    renderBoard();
    const sheet = await openSheet("VDK 2231");
    expect(within(sheet).queryByRole("form", { name: "Extend" })).toBeNull();
    expect(within(sheet).queryByRole("form", { name: "Move" })).toBeNull();
  });
});

describe("a clash", { timeout: 20_000 }, () => {
  it("flags the Booking red and moves it in one click to the Bay the server suggests", async () => {
    const s = story();
    const cx5 = { ...s.cx5, clash: true, suggestedMove: { bayId: s.f1.id, start: at("13:00") } };
    const axia = { ...s.axia, clash: true, end: at("13:00") };
    show(boardOf([s.w2, { ...s.g1, items: [axia, cx5] }, s.g2, s.f1], s.queue));
    backend.on("PATCH /api/admin/bookings/{id}/bay-time", moved(s.cx5.id, s.f1.id, "F1", "13:00", "16:30"));
    renderBoard();

    expect((await card("VCX 5520")).getAttribute("aria-label")).toMatch(/Clash/);
    expect((await card("BPP 7350")).getAttribute("aria-label")).toMatch(/Clash/);
    const clashes = screen.getByRole("region", { name: "Clashes" });
    expect(clashes.textContent).toContain("Mazda CX-5 VCX 5520 clashes with an overrun on G1.");
    fireEvent.click(within(clashes).getByRole("button", { name: "Move to F1 at 13:00" }));

    expect((await notice()).textContent).toContain("Moved Mazda CX-5 VCX 5520 to F1, 13:00–16:30.");
    // undoing the fix would put it back on the clash
    expect(within(await notice()).queryByRole("button", { name: "Undo" })).toBeNull();
    expect(backend.callsTo("PATCH /api/admin/bookings/{id}/bay-time")[0]!.body).toEqual({
      bayId: s.f1.id,
      start: at("13:00"),
    });
  });

  it("keeps the suggested move in the sheet while the Move form is folded away, with no Undo", async () => {
    const s = story();
    const cx5 = { ...s.cx5, clash: true, suggestedMove: { bayId: s.f1.id, start: at("13:00") } };
    show(boardOf([s.w2, { ...s.g1, items: [s.axia, cx5] }, s.g2, s.f1], s.queue));
    backend.on("PATCH /api/admin/bookings/{id}/bay-time", moved(s.cx5.id, s.f1.id, "F1", "13:00", "16:30"));
    renderBoard();

    const sheet = await openSheet("VCX 5520");
    expect(within(sheet).queryByRole("form", { name: "Move" })).toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: "Move to F1 at 13:00" }));
    expect((await notice()).textContent).toContain("Moved Mazda CX-5 VCX 5520 to F1, 13:00–16:30.");
    expect(within(await notice()).queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("says there's nowhere to go yet when the server has no suggestion", async () => {
    const s = story();
    const cx5 = { ...s.cx5, clash: true };
    show(boardOf([s.w2, { ...s.g1, items: [s.axia, cx5] }, s.g2, s.f1], s.queue));
    renderBoard();
    const clashes = await screen.findByRole("region", { name: "Clashes" });
    expect(clashes.textContent).toContain("No Bay is free for its whole time yet.");
    expect(within(clashes).queryByRole("button")).toBeNull();
  });
});

describe("undoing a no-show", { timeout: 20_000 }, () => {
  it("puts the Booking back while its Bay time is free", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    backend.on("POST /api/admin/bookings/{id}/undo-no-show", moved(s.vios.id, s.f1.id, "F1", "10:00", "13:30"));
    renderBoard();

    const sheet = await openSheet("WTV 1818");
    expect(within(sheet).queryByRole("form", { name: "Move" })).toBeNull();
    fireEvent.click(within(sheet).getByRole("button", { name: "Undo no-show" }));
    expect((await notice()).textContent).toContain("Toyota Vios WTV 1818 is back on F1, 10:00–13:30.");
    expect(backend.callsTo("POST /api/admin/bookings/{id}/undo-no-show")[0]!.path).toBe(
      `/api/admin/bookings/${s.vios.id}/undo-no-show`,
    );
  });

  it("is refused once the Bay's gone", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    backend.on("POST /api/admin/bookings/{id}/undo-no-show", problemReply("bay-time-clash", 409));
    renderBoard();
    const sheet = await openSheet("WTV 1818");
    fireEvent.click(within(sheet).getByRole("button", { name: "Undo no-show" }));
    expect((await problemNotice()).textContent).toContain("Someone else has that Bay time now.");
  });
});

describe("the Walk-in Queue card", { timeout: 20_000 }, () => {
  it("lists the Vehicles in order with the server's estimated starts", async () => {
    const s = story();
    show(boardOf(s.bays, [s.hrv, { ...s.bezza, estimatedStart: null }]));
    renderBoard();

    const queue = await screen.findByRole("region", { name: "Walk-in Queue" });
    const cars = within(queue).getAllByRole("listitem");
    expect(cars.map((c) => c.textContent)).toEqual([
      expect.stringMatching(/^1.*Honda HR-V 1\.8 V VHR 5061.*General Bay · 1 h 30 min.*Around 12:10/),
      expect.stringMatching(/^2.*Perodua Bezza 1\.3 AV VBZ 3302.*Wash Bay · 1 h.*No estimate yet/),
    ]);
    expect(within(queue).getByRole("link", { name: "Register a Walk-in" }).getAttribute("href")).toBe("/walk-ins");
  });

  it("pulls a Vehicle into the Bay chosen, or the next free one", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    backend.on("POST /api/admin/walk-ins/{id}/assign", {
      status: 200,
      body: {
        id: s.hrv.id,
        status: "assigned",
        position: 1,
        estimatedStart: null,
        customer: { id: uuid(), name: "Lim Wei", created: false },
        vehicleId: uuid(),
        job: { id: uuid(), code: "J1234567", bayId: s.f1.id, bayCode: "F1", start: at("10:40"), end: at("12:10") },
      },
    });
    renderBoard();

    const queue = await screen.findByRole("region", { name: "Walk-in Queue" });
    fireEvent.click(within(queue).getByRole("button", { name: "Put Honda HR-V 1.8 V VHR 5061 in a Bay" }));
    const pick = await screen.findByRole("dialog", { name: "Put Honda HR-V 1.8 V VHR 5061 in a Bay" });
    fireEvent.click(within(pick).getByRole("button", { name: /^F1, Film Bay/ }));

    expect((await notice()).textContent).toContain(
      "Honda HR-V 1.8 V VHR 5061 is in F1, 10:40–12:10. Its Customer was told it's their turn.",
    );
    const [call] = backend.callsTo("POST /api/admin/walk-ins/{id}/assign");
    expect(call!.path).toBe(`/api/admin/walk-ins/${s.hrv.id}/assign`);
    expect(call!.body).toEqual({ bayId: s.f1.id });

    fireEvent.click(within(queue).getByRole("button", { name: "Put Perodua Bezza 1.3 AV VBZ 3302 in a Bay" }));
    const next = await screen.findByRole("dialog", { name: /Bezza/ });
    fireEvent.click(within(next).getByRole("button", { name: "Next free Bay" }));
    await waitFor(() => expect(backend.callsTo("POST /api/admin/walk-ins/{id}/assign")).toHaveLength(2));
    expect(backend.callsTo("POST /api/admin/walk-ins/{id}/assign")[1]!.body).toEqual({});
  });

  it("lists the Bays that suit the work first, with how long each is free", async () => {
    const s = story();
    const busy = bay("G3", "general", [booking("11:30", "12:30", VIOS)]);
    show(boardOf([...s.bays, busy], s.queue));
    renderBoard();
    const queue = await screen.findByRole("region", { name: "Walk-in Queue" });
    fireEvent.click(within(queue).getByRole("button", { name: "Put Honda HR-V 1.8 V VHR 5061 in a Bay" }));
    const pick = await screen.findByRole("dialog", { name: /Put Honda/ });
    const bays = within(pick)
      .getAllByRole<HTMLButtonElement>("button")
      .filter((b) => b.textContent?.includes(" Bay "))
      .map((b) => [b.textContent, b.disabled]);
    expect(bays).toEqual([
      ["G2, General Bay Free for the rest of the day", false],
      ["F1, Film Bay Free for the rest of the day", false],
      ["G1, General Bay Busy until 16:30", true],
      ["G3, General Bay Free until 11:30", true],
    ]);
    expect(within(pick).getByText("Can't take this work: W2")).toBeTruthy();
  });

  it("says why a pull was refused", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    renderBoard();
    for (const [slug, status, words] of [
      ["no-bay-free", 409, "No suitable Bay is free now for the whole work."],
      ["walk-in-not-waiting", 409, "That Vehicle isn't waiting any more."],
      ["queue-order", 409, "A Vehicle earlier in the Walk-in Queue suits that Bay, so it goes first."],
      ["bay-unsuitable", 422, "That Bay doesn't suit the work."],
    ] as const) {
      backend.on("POST /api/admin/walk-ins/{id}/assign", problemReply(slug, status));
      const queue = await screen.findByRole("region", { name: "Walk-in Queue" });
      fireEvent.click(within(queue).getByRole("button", { name: /Put Honda/ }));
      fireEvent.click(
        within(await screen.findByRole("dialog", { name: /Put Honda/ })).getByRole("button", {
          name: "Next free Bay",
        }),
      );
      await waitFor(async () => expect((await problemNotice()).textContent).toContain(words));
    }
  });

  it("says when no Vehicle is waiting, and isn't shown on another day", async () => {
    const s = story();
    show(boardOf(s.bays, []));
    const { unmount } = renderBoard();
    const queue = await screen.findByRole("region", { name: "Walk-in Queue" });
    expect(queue.textContent).toContain("No Vehicles waiting");
    unmount();

    show(boardOf(s.bays, [], { date: "2026-12-13" }));
    renderBoard();
    await screen.findByRole("grid");
    expect(screen.queryByRole("region", { name: "Walk-in Queue" })).toBeNull();
  });
});

// the sheet's one primary button, and where it goes
const primary = (sheet: HTMLElement) => {
  const found = [...sheet.querySelectorAll<HTMLElement>(".button--primary")];
  expect(found).toHaveLength(1);
  return { name: found[0]!.textContent, href: found[0]!.getAttribute("href") };
};

async function closeSheet(sheet: HTMLElement) {
  fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

describe("the sheet's next step", { timeout: 20_000 }, () => {
  it("checks in a Booking the server says can be checked in, with its plate already searched", async () => {
    const s = story();
    const cx5 = { ...s.cx5, canCheckIn: true };
    show(boardOf([s.w2, { ...s.g1, items: [s.axia, cx5] }, s.g2, s.f1], s.queue));
    renderBoard();

    const sheet = await openSheet("VCX 5520");
    expect(primary(sheet)).toEqual({
      name: "Check in",
      href: `/check-in?plate=VCX+5520&branch=${BRANCH}`,
    });
    expect(within(sheet).getByRole("link", { name: "Open Booking" }).className).not.toMatch(/button--primary/);
  });

  it("opens the Booking instead when the server says it can't be checked in, even confirmed and today", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    renderBoard();
    let sheet = await openSheet("VCX 5520");
    expect(primary(sheet)).toEqual({ name: "Open Booking", href: `/bookings/${s.cx5.id}` });
    expect(within(sheet).queryByRole("link", { name: "Check in" })).toBeNull();
    await closeSheet(sheet);

    sheet = await openSheet("WTV 1818");
    expect(primary(sheet)).toEqual({ name: "Open Booking", href: `/bookings/${s.vios.id}` });
  });

  it("leads each Job with what its step needs next", async () => {
    const s = story();
    const at = (plate: string, status: string) => job("10:00", "10:30", vehicle("Perodua", "Myvi", plate), { status });
    const jobs = [at("CI 1", "checked_in"), at("QC 1", "qc"), at("RD 1", "ready"), at("CL 1", "collected"), s.axia];
    show(boardOf([...s.bays, ...jobs.slice(0, 4).map((j, i) => bay(`W${i + 3}`, "wash", [j]))], s.queue));
    renderBoard();

    const expected = [
      { name: "Finish check-in", href: `/check-in?job=${jobs[0]!.id}` },
      { name: "Open Job", href: `/jobs/${jobs[1]!.id}` },
      { name: "Checkout", href: `/jobs/${jobs[2]!.id}/checkout` },
      { name: "Open Job", href: `/jobs/${jobs[3]!.id}` },
      { name: "Open Job", href: `/jobs/${s.axia.id}` },
    ];
    for (const [i, j] of jobs.entries()) {
      const sheet = await openSheet(j.vehicle.plate);
      expect(primary(sheet)).toEqual(expected[i]);
      await closeSheet(sheet);
    }
  });

  it("gives a Detailer only Open, on their own Job", async () => {
    const s = story();
    const mine = s.axia.detailer.id;
    show(boardOf(s.bays, s.queue, { view: "limited", pickDay: false }));
    renderInApp(<BoardScreen viewer={mine} />);

    const sheet = await openSheet("BPP 7350");
    const links = within(sheet).getAllByRole("link");
    expect(links.map((l) => [l.textContent, l.getAttribute("href")])).toEqual([["Open", `/my-jobs/${s.axia.id}`]]);
    expect(sheet.querySelector(".button--primary")).toBeNull();
    await closeSheet(sheet);

    const booking = await openSheet("VCX 5520");
    expect(within(booking).queryByRole("link")).toBeNull();
  });
});

describe("a Detailer", { timeout: 20_000 }, () => {
  it("sees the flags and the queue but no actions", async () => {
    const s = story();
    const cx5 = { ...s.cx5, clash: true, suggestedMove: { bayId: s.f1.id, start: at("13:00") } };
    show(boardOf([s.w2, { ...s.g1, items: [s.axia, cx5] }, s.g2, s.f1], s.queue, { view: "limited", pickDay: false }));
    renderBoard();

    expect((await card("VCX 5520")).getAttribute("aria-label")).toMatch(/Clash/);
    expect(await dropTargetsWhileDragging("VCX 5520")).toBe(0);
    const clashes = screen.getByRole("region", { name: "Clashes" });
    expect(within(clashes).queryByRole("button")).toBeNull();
    const queue = screen.getByRole("region", { name: "Walk-in Queue" });
    expect(within(queue).queryByRole("button")).toBeNull();
    expect(within(queue).queryByRole("link")).toBeNull();
    expect(screen.queryByRole("link", { name: "New Booking" })).toBeNull();

    for (const plate of ["VCX 5520", "BPP 7350", "WTV 1818"]) {
      const sheet = await openSheet(plate);
      expect(within(sheet).queryByRole("form")).toBeNull();
      expect(within(sheet).queryByRole("button", { name: /Undo|Move|Extend/ })).toBeNull();
      expect(within(sheet).queryByRole("link", { name: "Open Booking" })).toBeNull();
      fireEvent.click(within(sheet).getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
  });
});

describe("in every language", { timeout: 20_000 }, () => {
  it("names the actions in BM and Chinese too", async () => {
    const s = story();
    show(boardOf(s.bays, s.queue));
    for (const locale of ["ms", "zh-CN"] as const) {
      const { unmount } = renderInApp(<BoardScreen />, locale);
      const queue = await screen.findByRole("region", { name: locale === "ms" ? "Giliran Walk-in" : "临时到店排队" });
      expect(within(queue).getAllByRole("listitem")).toHaveLength(2);
      unmount();
    }
  });
});
