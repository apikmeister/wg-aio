// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { JobDetailScreen } from "@/components/job-detail/job-detail-screen";
import { JobsScreen } from "@/components/job-lists/jobs-screen";
import { TodayScreen } from "@/components/job-lists/today-screen";
import { ARRIVALS } from "./support/arrivals";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { CLOCK } from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { JOB, staffJobBody } from "./support/jobs";
import { renderInApp } from "./support/render";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/jobs" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const id = (n: number) => `0193b6c0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const CHERAS = id(901);
const KOTA_DAMANSARA = id(902);
const BRANCHES = [
  { id: CHERAS, code: "CHR", name: { en: "Cheras", ms: "Cheras", "zh-CN": "蕉赖" }, doesFilm: true },
  {
    id: KOTA_DAMANSARA,
    code: "KD",
    name: { en: "Kota Damansara", ms: "Kota Damansara", "zh-CN": "哥打白沙罗" },
    doesFilm: false,
  },
];

type Step = "checked_in" | "in_progress" | "qc" | "ready" | "collected" | "cancelled";
const job = (n: number, step: Step, over: Record<string, unknown> = {}) => ({
  id: id(n),
  code: `JB${n}`,
  step,
  start: "2026-12-07T10:00:00+08:00",
  end: "2026-12-07T13:30:00+08:00",
  bay: { id: id(700), code: "B1" },
  vehicle: { make: "Honda", model: "Civic FE", plate: "WXY 8812" },
  customer: { firstName: "Ahmad", name: "Ahmad Rizal" },
  detailer: { id: id(800), name: "Amir" },
  ...over,
});

const COUNTS = { checked_in: 1, in_progress: 2, qc: 0, ready: 1, collected: 0 };
const TODAY = {
  date: "2026-12-07",
  counts: COUNTS,
  jobs: [
    job(1001, "checked_in"),
    job(1002, "in_progress", {
      vehicle: { make: "Toyota", model: "Vios", plate: "VBN 2231" },
      customer: { firstName: "Mei", name: "Lim Mei" },
      detailer: null,
    }),
    job(1003, "in_progress"),
    job(1004, "ready"),
  ],
};
const at = (time: string) => ({ start: `2026-12-07T${time}:00+08:00`, end: "2026-12-07T18:00:00+08:00" });
const BUSY_DAY = {
  counts: { checked_in: 1, in_progress: 2, qc: 1, ready: 2, collected: 1 },
  jobs: [
    job(1, "collected", at("08:00")),
    job(2, "checked_in", at("09:00")),
    job(3, "in_progress", at("09:00")),
    job(4, "ready", at("10:30")),
    job(5, "qc", at("10:30")),
    job(6, "in_progress", at("08:00")),
    job(7, "ready", at("08:00")),
  ],
};
const FILM_JOBS = [
  job(11, "in_progress", { start: "2026-12-05T10:00:00+08:00", end: "2026-12-08T18:00:00+08:00" }),
  job(12, "in_progress", { start: "2026-12-06T10:00:00+08:00", end: "2026-12-07T18:00:00+08:00" }),
  job(13, "in_progress", { start: "2026-12-07T10:00:00+08:00", end: "2026-12-08T18:00:00+08:00" }),
  job(14, "in_progress"),
];
const EMPTY_TODAY = {
  date: "2026-12-07",
  counts: { checked_in: 0, in_progress: 0, qc: 0, ready: 0, collected: 0 },
  jobs: [],
};

const todayWith = (over: Record<string, unknown>) =>
  backend.on("GET /api/admin/today", { status: 200, body: { ...TODAY, ...over } });
const findFigures = async () =>
  within(await screen.findByRole("list", { name: "Today in numbers" })).getAllByRole("listitem");
const findJobs = async () => within(await screen.findByRole("list", { name: "Jobs" })).getAllByRole("listitem");
const codes = (rows: HTMLElement[]) => rows.map((li) => within(li).getByText(/^JB\d+$/).textContent);
// the yellow cell and ring are styled off this attribute
const highlighted = (items: HTMLElement[]) => items.map((li) => li.hasAttribute("data-ready"));
const stepFilter = () => within(screen.getByRole("radiogroup", { name: "Jobs by step" }));

const branches = (list = [BRANCHES[0]]) =>
  backend.on("GET /api/admin/branches", { status: 200, body: { branches: list } });
const lastQuery = (route: string) => backend.callsTo(route).at(-1)?.query;

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  sessionStorage.clear();
  branches();
});

describe("the Today list", () => {
  it("names the Branch and the day", async () => {
    backend.on("GET /api/admin/today", { status: 200, body: TODAY });
    renderInApp(<TodayScreen />);
    expect(await screen.findByRole("heading", { level: 1, name: "Today at Cheras" })).toBeTruthy();
    expect(screen.getByText("Mon, 7 Dec 2026")).toBeTruthy();
    expect(screen.getByRole("link", { name: "All Jobs" }).getAttribute("href")).toBe("/jobs");
  });

  it("adds up the server's counts into today, in the bays and ready to hand back", async () => {
    todayWith({ counts: { checked_in: 1, in_progress: 2, qc: 3, ready: 4, collected: 5 } });
    renderInApp(<TodayScreen />);
    const figures = await findFigures();
    expect(figures.map((li) => li.textContent)).toEqual(["15Jobs today", "6In the bays", "4Ready to hand back"]);
  });

  it("shows only the Ready Jobs from the Ready count, and all of them again", async () => {
    todayWith(BUSY_DAY);
    renderInApp(<TodayScreen />);
    const [today, bays, ready] = await findFigures();
    expect(within(today!).queryByRole("button")).toBeNull();
    expect(within(bays!).queryByRole("button")).toBeNull();
    const press = within(ready!).getByRole("button", { name: /Ready to hand back/ });
    fireEvent.click(press);
    expect(press.getAttribute("aria-pressed")).toBe("true");
    expect(codes(await findJobs())).toEqual(["JB7", "JB4"]);
    fireEvent.click(press);
    expect(press.getAttribute("aria-pressed")).toBe("false");
    expect(await findJobs()).toHaveLength(7);
  });

  it("leaves the Ready count plain at zero", async () => {
    todayWith({ counts: { checked_in: 1, in_progress: 2, qc: 0, ready: 0, collected: 4 } });
    renderInApp(<TodayScreen />);
    const [, , ready] = await findFigures();
    expect(ready!.textContent).toBe("0Ready to hand back");
    expect(within(ready!).queryByRole("button")).toBeNull();
  });

  it("rings only the Ready cards", async () => {
    todayWith(BUSY_DAY);
    renderInApp(<TodayScreen />);
    const cards = await findJobs();
    expect(codes(cards)).toEqual(["JB7", "JB4", "JB5", "JB6", "JB3", "JB2", "JB1"]);
    expect(highlighted(cards)).toEqual([true, true, false, false, false, false, false]);
  });

  it("puts Ready first, then QC, In progress, Checked in and Collected, each by start time", async () => {
    todayWith(BUSY_DAY);
    renderInApp(<TodayScreen />);
    expect(codes(await findJobs())).toEqual(["JB7", "JB4", "JB5", "JB6", "JB3", "JB2", "JB1"]);
  });

  it("says how many Jobs start when", async () => {
    todayWith(BUSY_DAY);
    renderInApp(<TodayScreen />);
    expect(await screen.findByText("Starts: 08:00 ×3 · 09:00 ×2 · 10:30 ×2")).toBeTruthy();
  });

  it("dates the end of a Job that isn't today, and counts only today's starts", async () => {
    todayWith({ jobs: FILM_JOBS });
    renderInApp(<TodayScreen />);
    const cards = await findJobs();
    expect(codes(cards)).toEqual(["JB11", "JB12", "JB13", "JB14"]);
    expect(within(cards[0]!).getByText("Sat 5 Dec 10:00 – Tue 8 Dec 18:00")).toBeTruthy();
    expect(within(cards[1]!).getByText("Sun 6 Dec 10:00 – 18:00")).toBeTruthy();
    expect(within(cards[2]!).getByText("10:00 – Tue 8 Dec 18:00")).toBeTruthy();
    expect(within(cards[3]!).getByText("10:00–13:30")).toBeTruthy();
    expect(screen.getByText("Starts: 10:00 ×2")).toBeTruthy();
  });

  it("splits the days at midnight in Malaysia", async () => {
    todayWith({
      jobs: [
        job(21, "in_progress", { start: "2026-12-06T15:59:00Z", end: "2026-12-07T01:00:00Z" }),
        job(22, "in_progress", { start: "2026-12-06T16:00:00Z", end: "2026-12-07T15:59:00Z" }),
      ],
    });
    renderInApp(<TodayScreen />);
    const cards = await findJobs();
    expect(within(cards[0]!).getByText("Sun 6 Dec 23:59 – 09:00")).toBeTruthy();
    expect(within(cards[1]!).getByText("00:00–23:59")).toBeTruthy();
    expect(screen.getByText("Starts: 00:00 ×1")).toBeTruthy();
  });

  it("leaves the starts out when every Job began before today", async () => {
    todayWith({ jobs: FILM_JOBS.slice(0, 2) });
    renderInApp(<TodayScreen />);
    expect(await findJobs()).toHaveLength(2);
    expect(screen.queryByText(/^Starts:/)).toBeNull();
  });

  it.each([
    ["ms", "Kerja", "Ahd, 6 Dis 10:00 – 18:00", "10:00 – Sel, 8 Dis 18:00"],
    ["zh-CN", "工单", "12月6日周日 10:00 – 18:00", "10:00 – 12月8日周二 18:00"],
  ] as const)("dates them in the reader's language too (%s)", async (locale, jobs, began, ends) => {
    todayWith({ jobs: FILM_JOBS });
    renderInApp(<TodayScreen />, locale);
    const list = within(await screen.findByRole("list", { name: jobs }));
    expect(list.getByText(began)).toBeTruthy();
    expect(list.getByText(ends)).toBeTruthy();
  });

  it("narrows to one step in a tap, each step with the server's count", async () => {
    // numbers the list itself doesn't add up to, so they can only come from the server
    todayWith({ ...BUSY_DAY, counts: { checked_in: 3, in_progress: 14, qc: 5, ready: 6, collected: 7 } });
    renderInApp(<TodayScreen />);
    await findJobs();
    expect(
      stepFilter()
        .getAllByRole("radio")
        .map((r) => r.textContent),
    ).toEqual(["All 35", "Checked in 3", "In progress 14", "QC 5", "Ready 6", "Collected 7"]);
    expect(stepFilter().getByRole("radio", { name: "All 35" }).getAttribute("aria-checked")).toBe("true");

    fireEvent.click(stepFilter().getByRole("radio", { name: "In progress 14" }));
    expect(codes(await findJobs())).toEqual(["JB6", "JB3"]);
    expect(stepFilter().getByRole("radio", { name: "In progress 14" }).getAttribute("aria-checked")).toBe("true");

    fireEvent.click(stepFilter().getByRole("radio", { name: "All 35" }));
    expect(await findJobs()).toHaveLength(7);
  });

  it("says when no Job is at the chosen step", async () => {
    backend.on("GET /api/admin/today", { status: 200, body: TODAY });
    renderInApp(<TodayScreen />);
    await findJobs();
    fireEvent.click(stepFilter().getByRole("radio", { name: "QC 0" }));
    expect(screen.getByText("No Jobs at QC right now")).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Jobs" })).toBeNull();
    expect(screen.queryByText("No Jobs today")).toBeNull();
  });

  it("keeps the chosen step when the list refreshes", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      todayWith(BUSY_DAY);
      renderInApp(<TodayScreen />);
      await findJobs();
      fireEvent.click(stepFilter().getByRole("radio", { name: "Ready 2" }));

      todayWith({ counts: { ...BUSY_DAY.counts, ready: 1, collected: 2 }, jobs: [job(4, "ready", at("10:30"))] });
      vi.advanceTimersByTime(30_000);
      const ready = await stepFilter().findByRole("radio", { name: "Ready 1" });
      expect(ready.getAttribute("aria-checked")).toBe("true");
      expect(codes(await findJobs())).toEqual(["JB4"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows each Job as a card that opens the Job", async () => {
    todayWith({ jobs: [job(1003, "in_progress")] });
    renderInApp(<TodayScreen />);
    const [card] = await findJobs();
    for (const shown of [
      "WXY 8812",
      "In progress",
      "Honda Civic FE",
      "Ahmad Rizal",
      "With Amir",
      "Bay B1",
      "10:00–13:30",
      "JB1003",
    ])
      expect(within(card!).getByText(shown)).toBeTruthy();
    expect(within(card!).getByRole("link", { name: "Honda Civic FE WXY 8812" }).getAttribute("href")).toBe(
      `/jobs/${id(1003)}`,
    );
    expect(within(card!).queryByText("No plate")).toBeNull();
    expect(within(card!).queryByText("No Detailer yet")).toBeNull();
  });

  it("tags a car with no plate and a Job nobody is on yet", async () => {
    todayWith({
      jobs: [
        job(1002, "checked_in", { vehicle: { make: "Toyota", model: "Vios", plate: null }, detailer: null }),
        job(1005, "checked_in", { vehicle: { make: null, model: null, plate: null } }),
      ],
    });
    renderInApp(<TodayScreen />);
    const [vios, unknown] = await findJobs();
    expect(within(vios!).getByText("No plate")).toBeTruthy();
    expect(within(vios!).getByText("No Detailer yet")).toBeTruthy();
    expect(within(vios!).getByRole("link", { name: "Toyota Vios" }).getAttribute("href")).toBe(`/jobs/${id(1002)}`);
    expect(within(unknown!).getByText("No Vehicle details")).toBeTruthy();
    expect(within(unknown!).getByRole("link").getAttribute("href")).toBe(`/jobs/${id(1005)}`);
  });

  it("shows only the first name when the server sends no full name, and sends a Detailer to their own view", async () => {
    backend.on("GET /api/admin/today", {
      status: 200,
      body: { ...TODAY, jobs: [job(1001, "checked_in", { customer: { firstName: "Ahmad", name: null } })] },
    });
    renderInApp(<TodayScreen detailer />);
    const [card] = await findJobs();
    expect(within(card!).getByText("Ahmad")).toBeTruthy();
    expect(within(card!).getByRole("link").getAttribute("href")).toBe(`/my-jobs/${id(1001)}`);
  });

  it("lets the Owner pick a Branch, kept in the address", async () => {
    branches(BRANCHES);
    backend.on("GET /api/admin/today", { status: 200, body: TODAY });
    renderInApp(<TodayScreen branch={KOTA_DAMANSARA} />);
    await findFigures();
    expect(lastQuery("GET /api/admin/today")?.get("branchId")).toBe(KOTA_DAMANSARA);

    const nav = screen.getByRole("navigation", { name: "Branches" });
    expect(within(nav).getByRole("link", { name: "Cheras" }).getAttribute("href")).toBe(`/today?branch=${CHERAS}`);
    expect(within(nav).getByRole("link", { name: "Kota Damansara" }).getAttribute("aria-current")).toBe("page");
  });

  it("shows a skeleton, not the last Branch's Jobs, while another Branch loads", async () => {
    branches(BRANCHES);
    todayWith(BUSY_DAY);
    const view = renderInApp(<TodayScreen branch={CHERAS} />);
    await findJobs();

    let release = () => {};
    backend.on(
      "GET /api/admin/today",
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 200, body: TODAY });
        }),
    );
    view.rerender(<TodayScreen branch={KOTA_DAMANSARA} />);
    expect(await screen.findByRole("status", { name: "Loading" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Today at Kota Damansara" })).toBeTruthy();
    expect(screen.queryByText("Mon, 7 Dec 2026")).toBeNull();
    expect(screen.queryByRole("list", { name: "Jobs" })).toBeNull();
    await waitFor(() => expect(lastQuery("GET /api/admin/today")?.get("branchId")).toBe(KOTA_DAMANSARA));
    release();
    expect(await findJobs()).toHaveLength(4);
  });

  it("keeps the chosen step when the Branch changes", async () => {
    branches(BRANCHES);
    todayWith(BUSY_DAY);
    const view = renderInApp(<TodayScreen branch={CHERAS} />);
    await findJobs();
    fireEvent.click(stepFilter().getByRole("radio", { name: "Ready 2" }));

    backend.on("GET /api/admin/today", { status: 200, body: TODAY });
    view.rerender(<TodayScreen branch={KOTA_DAMANSARA} />);
    const ready = await screen.findByRole("radio", { name: "Ready 1" });
    expect(ready.getAttribute("aria-checked")).toBe("true");
    expect(codes(await findJobs())).toEqual(["JB1004"]);
  });

  it("starts on the first Branch when the address names none it knows", async () => {
    branches(BRANCHES);
    backend.on("GET /api/admin/today", { status: 200, body: TODAY });
    renderInApp(<TodayScreen branch="nonsense" />);
    await findFigures();
    expect(lastQuery("GET /api/admin/today")?.get("branchId")).toBe(CHERAS);
  });

  it("offers no Branch choice to someone with one Branch", async () => {
    backend.on("GET /api/admin/today", { status: 200, body: TODAY });
    renderInApp(<TodayScreen />);
    await findFigures();
    expect(screen.queryByRole("navigation", { name: "Branches" })).toBeNull();
  });

  it("keeps its heading when there's no Branch to show", async () => {
    branches([]);
    renderInApp(<TodayScreen />);
    expect(await screen.findByText("No Branch to show yet")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Today" })).toBeTruthy();
  });

  it("lists the cars still to arrive, each a way into check-in, and how many wait in the queue", async () => {
    backend.on("GET /api/admin/today", { status: 200, body: TODAY });
    backend.on("GET /api/public/clock", { status: 200, body: CLOCK });
    backend.on("GET /api/admin/board", {
      status: 200,
      body: { ...ARRIVALS, queue: [{ id: id(950) }, { id: id(951) }] },
    });
    renderInApp(<TodayScreen />);
    const coming = await screen.findByRole("list", { name: "3 cars still to arrive" });
    expect(backend.callsTo("GET /api/admin/board")[0]?.query.toString()).toBe(`branchId=${CHERAS}&date=2026-12-12`);
    const links = within(coming).getAllByRole("link");
    expect(links.map((a) => a.textContent)).toEqual([
      "10:00WXY 8812Honda Civic FEAhmad Rizal · Premium Car Wash",
      "11:30VBN 2201Perodua MyviLim Wei · Premium Car Wash",
      "15:00Toyota ViosTan Mei Ling · Premium Car Wash",
    ]);
    // the scanner needs a full page load, and a car with no plate opens its Booking instead
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      `/check-in?branch=${CHERAS}&plate=WXY%208812`,
      `/check-in?branch=${CHERAS}&plate=VBN%202201`,
      `/bookings/${ARRIVALS.bays[0]!.items[2]!.id}`,
    ]);
    expect(screen.getByRole("link", { name: "2 in the Walk-in Queue" }).getAttribute("href")).toBe("/board");
  });

  it("shows a Detailer the cars still to arrive, with nothing to check in", async () => {
    backend.on("GET /api/admin/today", { status: 200, body: TODAY });
    backend.on("GET /api/public/clock", { status: 200, body: CLOCK });
    backend.on("GET /api/admin/board", { status: 200, body: ARRIVALS });
    renderInApp(<TodayScreen detailer />);
    const coming = await screen.findByRole("list", { name: "3 cars still to arrive" });
    expect(within(coming).getAllByRole("listitem")).toHaveLength(3);
    expect(within(coming).queryByRole("link")).toBeNull();
    expect(screen.queryByRole("link", { name: /Walk-in Queue/ })).toBeNull();
  });

  it("says when there are no Jobs today", async () => {
    backend.on("GET /api/admin/today", { status: 200, body: EMPTY_TODAY });
    renderInApp(<TodayScreen />);
    expect(await screen.findByText("No Jobs yet today")).toBeTruthy();
  });

  it("shows a skeleton while loading", async () => {
    let release = () => {};
    backend.on(
      "GET /api/admin/today",
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 200, body: EMPTY_TODAY });
        }),
    );
    renderInApp(<TodayScreen />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/admin/today")).toHaveLength(1));
    release();
    expect(await screen.findByText("No Jobs yet today")).toBeTruthy();
  });

  it("shows the problem, its trace id and a retry", async () => {
    backend.on("GET /api/admin/today", problemReply("internal", 500));
    renderInApp(<TodayScreen />);
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();

    backend.on("GET /api/admin/today", { status: 200, body: EMPTY_TODAY });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No Jobs yet today")).toBeTruthy();
  });

  it("shows only the refusal when the role never sees Jobs, though the Branches load", async () => {
    branches(BRANCHES);
    backend.on("GET /api/admin/today", problemReply("forbidden", 403));
    renderInApp(<TodayScreen />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Branches" })).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText("Cheras")).toBeNull();
  });

  it("speaks the reader's language", async () => {
    backend.on("GET /api/admin/today", { status: 200, body: TODAY });
    renderInApp(<TodayScreen />, "ms");
    expect(await screen.findByRole("list", { name: "Hari ini dalam angka" })).toBeTruthy();
  });
});

describe("the Jobs list", () => {
  const page = (jobs: object[], nextCursor: string | null = null) => ({ status: 200, body: { jobs, nextCursor } });

  it("lists the Branch's Jobs and pages on with the cursor", async () => {
    backend.on("GET /api/admin/jobs", (call) =>
      call.query.get("cursor") === "c2"
        ? page([job(1003, "collected", { start: "2026-12-01T09:00:00+08:00", end: "2026-12-01T12:00:00+08:00" })])
        : page([job(1001, "ready"), job(1002, "cancelled")], "c2"),
    );
    renderInApp(<JobsScreen />);

    const list = await screen.findByRole("list", { name: "Jobs" });
    let rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText("JB1001")).toBeTruthy();
    expect(within(rows[0]!).getByText("Ready")).toBeTruthy();
    expect(within(rows[0]!).getByText(/7 Dec 2026/)).toBeTruthy();
    // the plate in its tile, the car by name, and who has it
    expect(within(rows[0]!).getByText("WXY 8812")).toBeTruthy();
    expect(within(rows[0]!).getByRole("link", { name: "Honda Civic FE" })).toBeTruthy();
    expect(within(rows[0]!).getByText("Detailer: Amir")).toBeTruthy();
    expect(within(rows[1]!).getByText("Cancelled")).toBeTruthy();
    expect(
      within(list)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")),
    ).toEqual([`/jobs/${id(1001)}`, `/jobs/${id(1002)}`]);
    expect(lastQuery("GET /api/admin/jobs")?.get("branchId")).toBe(CHERAS);
    expect(lastQuery("GET /api/admin/jobs")?.has("cursor")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Show more Jobs" }));
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(3));
    rows = within(list).getAllByRole("listitem");
    expect(within(rows[2]!).getByText(/1 Dec 2026/)).toBeTruthy();
    expect(lastQuery("GET /api/admin/jobs")?.get("cursor")).toBe("c2");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Show more Jobs" })).toBeNull());
  });

  it("filters by step through the server", async () => {
    backend.on("GET /api/admin/jobs", page([]));
    renderInApp(<JobsScreen />);
    await screen.findByText("No Jobs match");

    const steps = screen.getByRole("radiogroup", { name: "Step" });
    fireEvent.click(within(steps).getByRole("radio", { name: "Cancelled" }));
    await waitFor(() => expect(lastQuery("GET /api/admin/jobs")?.get("step")).toBe("cancelled"));

    fireEvent.click(within(steps).getByRole("radio", { name: "All steps" }));
    await waitFor(() => expect(lastQuery("GET /api/admin/jobs")?.has("step")).toBe(false));
  });

  it("filters by a date range through the server", async () => {
    backend.on("GET /api/admin/jobs", page([]));
    renderInApp(<JobsScreen />);
    await screen.findByText("No Jobs match");

    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-01" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-12-07" } });
    // two quick changes race each other to the server, so look for the one that has both
    await waitFor(() =>
      expect(
        backend
          .callsTo("GET /api/admin/jobs")
          .some((c) => c.query.get("from") === "2026-12-01" && c.query.get("to") === "2026-12-07"),
      ).toBe(true),
    );
    expect(await screen.findByText("No Jobs match")).toBeTruthy();
  });

  it("shows the server's word when the dates are the wrong way round", async () => {
    backend.on("GET /api/admin/jobs", (call) =>
      call.query.has("from")
        ? problemReply("validation", 400, { errors: [{ path: "to", message: "from is after to" }] })
        : page([]),
    );
    renderInApp(<JobsScreen />);
    await screen.findByText("No Jobs match");
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-09" } });
    expect(await screen.findByText("The first day must be on or before the last day.")).toBeTruthy();
  });

  it("doesn't call every refused input reversed dates", async () => {
    backend.on("GET /api/admin/jobs", (call) =>
      call.query.has("from")
        ? problemReply("validation", 400, { errors: [{ path: "from", message: "Invalid date" }] })
        : problemReply("validation", 400, { errors: [{ path: "cursor", message: "Not a cursor" }] }),
    );
    renderInApp(<JobsScreen />);
    expect(await screen.findByText("Check the highlighted details.")).toBeTruthy();
    expect(screen.queryByText("The first day must be on or before the last day.")).toBeNull();
  });

  it("lets the Owner pick a Branch, kept in the address", async () => {
    branches(BRANCHES);
    backend.on("GET /api/admin/jobs", page([]));
    renderInApp(<JobsScreen filter={{ branch: KOTA_DAMANSARA }} />);
    await screen.findByText("No Jobs match");
    expect(lastQuery("GET /api/admin/jobs")?.get("branchId")).toBe(KOTA_DAMANSARA);

    const nav = screen.getByRole("navigation", { name: "Branches" });
    expect(within(nav).getByRole("link", { name: "Cheras" }).getAttribute("href")).toBe(`/jobs?branch=${CHERAS}`);
    expect(within(nav).getByRole("link", { name: "Kota Damansara" }).getAttribute("aria-current")).toBe("page");
  });

  it("keeps the dates folded away until asked for, and open when the address has them", async () => {
    backend.on("GET /api/admin/jobs", page([]));
    const { unmount } = renderInApp(<JobsScreen />);
    await screen.findByText("No Jobs match");
    const dates = () => screen.getByText("Dates").closest("details")!;
    expect(dates().open).toBe(false);
    fireEvent.click(screen.getByText("Dates"));
    expect(dates().open).toBe(true);
    unmount();

    renderInApp(<JobsScreen filter={{ from: "2026-12-01" }} />);
    await screen.findByText("No Jobs match");
    expect(dates().open).toBe(true);
  });

  it("starts from the step and dates in the address", async () => {
    backend.on("GET /api/admin/jobs", page([]));
    renderInApp(<JobsScreen filter={{ step: "qc", from: "2026-12-01", to: "2026-12-07" }} />);
    await screen.findByText("No Jobs match");
    const asked = lastQuery("GET /api/admin/jobs")!;
    expect([asked.get("step"), asked.get("from"), asked.get("to")]).toEqual(["qc", "2026-12-01", "2026-12-07"]);
    const steps = screen.getByRole("radiogroup", { name: "Step" });
    expect(within(steps).getByRole("radio", { name: "QC" }).getAttribute("aria-checked")).toBe("true");
    expect((screen.getByLabelText("From") as HTMLInputElement).value).toBe("2026-12-01");
    expect((screen.getByLabelText("To") as HTMLInputElement).value).toBe("2026-12-07");
  });

  it("keeps the step and dates in the address, so Back comes back to the same list", async () => {
    branches(BRANCHES);
    backend.on("GET /api/admin/jobs", page([]));
    renderInApp(<JobsScreen filter={{ branch: KOTA_DAMANSARA }} />);
    await screen.findByText("No Jobs match");

    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Step" })).getByRole("radio", { name: "QC" }));
    expect(router.replace).toHaveBeenLastCalledWith(`/jobs?branch=${KOTA_DAMANSARA}&step=qc`, { scroll: false });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-01" } });
    expect(router.replace).toHaveBeenLastCalledWith(`/jobs?branch=${KOTA_DAMANSARA}&step=qc&from=2026-12-01`, {
      scroll: false,
    });
    // switching Branch keeps the rest
    const nav = screen.getByRole("navigation", { name: "Branches" });
    expect(within(nav).getByRole("link", { name: "Cheras" }).getAttribute("href")).toBe(
      `/jobs?branch=${CHERAS}&step=qc&from=2026-12-01`,
    );
    expect(router.push).not.toHaveBeenCalled();
  });

  it("searches by plate, phone or name through the server, kept in the address with the other filters", async () => {
    branches(BRANCHES);
    backend.on("GET /api/admin/jobs", (call) =>
      call.query.has("q") ? page([job(1001, "qc")]) : page([job(1001, "qc"), job(1002, "qc")]),
    );
    renderInApp(<JobsScreen filter={{ branch: KOTA_DAMANSARA, step: "qc" }} />);
    await waitFor(() =>
      expect(within(screen.getByRole("list", { name: "Jobs" })).getAllByRole("listitem")).toHaveLength(2),
    );

    const box = within(screen.getByRole("search")).getByRole("searchbox", { name: "Plate, phone or name" });
    fireEvent.change(box, { target: { value: "  VBN 12 " } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() =>
      expect(within(screen.getByRole("list", { name: "Jobs" })).getAllByRole("listitem")).toHaveLength(1),
    );
    const asked = lastQuery("GET /api/admin/jobs")!;
    expect([asked.get("q"), asked.get("step"), asked.get("branchId")]).toEqual(["VBN 12", "qc", KOTA_DAMANSARA]);
    expect(router.replace).toHaveBeenLastCalledWith(`/jobs?branch=${KOTA_DAMANSARA}&step=qc&q=VBN+12`, {
      scroll: false,
    });
    // a step or Branch change keeps the search
    fireEvent.click(within(screen.getByRole("radiogroup", { name: "Step" })).getByRole("radio", { name: "Ready" }));
    expect(router.replace).toHaveBeenLastCalledWith(`/jobs?branch=${KOTA_DAMANSARA}&step=ready&q=VBN+12`, {
      scroll: false,
    });
    const nav = screen.getByRole("navigation", { name: "Branches" });
    expect(within(nav).getByRole("link", { name: "Cheras" }).getAttribute("href")).toBe(
      `/jobs?branch=${CHERAS}&step=ready&q=VBN+12`,
    );

    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(router.replace).toHaveBeenLastCalledWith(`/jobs?branch=${KOTA_DAMANSARA}&step=ready`, { scroll: false });
    await waitFor(() => expect(lastQuery("GET /api/admin/jobs")?.has("q")).toBe(false));
  });

  it("asks for two characters before searching", async () => {
    backend.on("GET /api/admin/jobs", page([]));
    renderInApp(<JobsScreen />);
    await screen.findByText("No Jobs match");
    fireEvent.change(screen.getByRole("searchbox", { name: "Plate, phone or name" }), { target: { value: "V" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("Type at least 2 characters.")).toBeTruthy();
    expect(backend.callsTo("GET /api/admin/jobs").some((c) => c.query.has("q"))).toBe(false);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("says what was searched for when nothing matches", async () => {
    backend.on("GET /api/admin/jobs", page([]));
    renderInApp(<JobsScreen filter={{ q: "Zzz" }} />);
    expect(
      await screen.findByText("Nothing matches “Zzz”. Check the plate, phone or name, or try another step or dates."),
    ).toBeTruthy();
  });

  it("starts from the search in the address and follows it on Back, and a Job's All Jobs link keeps it", async () => {
    backend.on("GET /api/admin/jobs", page([job(1001, "qc")]));
    const list = renderInApp(<JobsScreen filter={{ q: "011-0000 1004" }} />);
    await screen.findByRole("list", { name: "Jobs" });
    expect(lastQuery("GET /api/admin/jobs")?.get("q")).toBe("011-0000 1004");
    const box = () => screen.getByRole("searchbox", { name: "Plate, phone or name" }) as HTMLInputElement;
    expect(box().value).toBe("011-0000 1004");

    // Back to an earlier address
    list.rerender(<JobsScreen filter={{ q: "Rajesh" }} />);
    await waitFor(() => expect(lastQuery("GET /api/admin/jobs")?.get("q")).toBe("Rajesh"));
    expect(box().value).toBe("Rajesh");
    list.unmount();

    backend.on("GET /api/admin/jobs/{id}", { status: 200, body: staffJobBody() });
    renderInApp(<JobDetailScreen id={JOB} />);
    await screen.findByRole("heading", { level: 1 });
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "All Jobs" }).getAttribute("href")).toBe(
        `/jobs?branch=${CHERAS}&q=Rajesh`,
      ),
    );
  });

  it("offers a Detailer no search, and never sends one for them", async () => {
    backend.on("GET /api/admin/jobs", page([job(1001, "qc")]));
    renderInApp(<JobsScreen detailer filter={{ q: "VBN" }} />);
    await screen.findByRole("list", { name: "Jobs" });
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("search")).toBeNull();
    expect(backend.callsTo("GET /api/admin/jobs").some((c) => c.query.has("q"))).toBe(false);
  });

  it("narrows to the Jobs with an open Problem, and tags them", async () => {
    backend.on("GET /api/admin/jobs", page([{ ...job(1001, "in_progress"), openProblem: true }]));
    renderInApp(<JobsScreen />);
    const list = await screen.findByRole("list", { name: "Jobs" });
    expect(within(list).getByText("Problem reported")).toBeTruthy();
    expect(lastQuery("GET /api/admin/jobs")?.has("problem")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Open problems" }));
    await waitFor(() => expect(lastQuery("GET /api/admin/jobs")?.get("problem")).toBe("open"));
  });

  it("sends a Job's All Jobs link back to the list as it was left", async () => {
    backend.on("GET /api/admin/jobs", page([job(1001, "qc")]));
    const list = renderInApp(<JobsScreen filter={{ step: "qc" }} />);
    await screen.findByRole("list", { name: "Jobs" });
    list.unmount();

    backend.on("GET /api/admin/jobs/{id}", { status: 200, body: staffJobBody() });
    renderInApp(<JobDetailScreen id={JOB} />);
    await screen.findByRole("heading", { level: 1 });
    await waitFor(() =>
      expect(screen.getByRole("link", { name: "All Jobs" }).getAttribute("href")).toBe(
        `/jobs?branch=${CHERAS}&step=qc`,
      ),
    );
  });

  it("shows a skeleton while loading", async () => {
    let release = () => {};
    backend.on(
      "GET /api/admin/jobs",
      () =>
        new Promise((resolve) => {
          release = () => resolve(page([]));
        }),
    );
    renderInApp(<JobsScreen />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/admin/jobs")).toHaveLength(1));
    release();
    expect(await screen.findByText("No Jobs match")).toBeTruthy();
  });

  it("shows the problem, its trace id and a retry", async () => {
    backend.on("GET /api/admin/jobs", problemReply("internal", 500));
    renderInApp(<JobsScreen />);
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();

    backend.on("GET /api/admin/jobs", page([]));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No Jobs match")).toBeTruthy();
  });

  it("shows only the refusal when the role never sees Jobs, though the Branches load", async () => {
    branches(BRANCHES);
    backend.on("GET /api/admin/jobs", problemReply("forbidden", 403));
    renderInApp(<JobsScreen />);
    // nothing to filter while the answer is out either
    expect(screen.queryByRole("radiogroup", { name: "Step" })).toBeNull();
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Branches" })).toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Step" })).toBeNull();
    expect(screen.queryByLabelText("From")).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("links to today's list", async () => {
    backend.on("GET /api/admin/jobs", page([]));
    renderInApp(<JobsScreen />);
    await screen.findByText("No Jobs match");
    expect(screen.getByRole("link", { name: "Today" }).getAttribute("href")).toBe("/today");
  });

  it("speaks the reader's language", async () => {
    backend.on("GET /api/admin/jobs", page([job(1001, "qc")]));
    renderInApp(<JobsScreen />, "zh-CN");
    const list = await screen.findByRole("list", { name: "工单" });
    expect(within(list).getByText(/2026/)).toBeTruthy();
    expect(screen.getByRole("searchbox", { name: "车牌、电话或姓名" })).toBeTruthy();
  });
});
