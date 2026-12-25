// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react";
import { HydrationBoundary } from "@tanstack/react-query";
import type { DehydratedState } from "@tanstack/react-query";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardScreen } from "@/components/board/board-screen";
import { MemberHome } from "@/components/club/home";
import { JobsScreen } from "@/components/job-lists/jobs-screen";
import { QueryProvider } from "@/components/query-provider";
import { serverApi } from "@/lib/server/api";
import type { ServerEnv } from "@/lib/server/env";
import { boardFill, clubHomeFill, jobsFill, prefetched } from "@/lib/server/prefetch";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { NEXT_VISIT, homeBody, tierBody } from "./support/club";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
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
const KD = id(901);
const SA = id(902);
const BRANCHES = [
  { id: KD, code: "KD", name: { en: "Kota Damansara" }, doesFilm: true },
  { id: SA, code: "SA", name: { en: "Shah Alam" }, doesFilm: false },
];
const DAY = "2026-12-12";
const at = (hhmm: string) => `${DAY}T${hhmm}:00+08:00`;

const board = (date: string) => ({
  view: "full",
  pickDay: true,
  date,
  now: at("10:40"),
  hours: { opensAt: "09:00", closesAt: "21:00" },
  bays: [
    {
      id: id(700),
      code: "W1",
      type: "wash",
      active: true,
      items: [
        {
          kind: "booking",
          id: id(1),
          start: `${date}T10:00:00+08:00`,
          end: `${date}T11:00:00+08:00`,
          vehicle: { make: "Perodua", model: "Axia", plate: "WXY 1234" },
          customer: { name: "Lim Wei", phone: null },
          status: "confirmed",
          services: [{ en: "Premium Car Wash" }],
          totalSen: 6000,
        },
      ],
    },
  ],
  queue: [],
});

const job = {
  id: id(1001),
  code: "JB1001",
  step: "in_progress",
  start: at("10:00"),
  end: at("13:30"),
  bay: { id: id(700), code: "B1" },
  vehicle: { make: "Honda", model: "Civic FE", plate: "VBN 2231" },
  customer: { firstName: "Ahmad", name: "Ahmad Rizal" },
  detailer: { id: id(800), name: "Amir" },
};

const env = {
  backendUrl: "",
  apiKey: "k".repeat(32),
  origins: { admin: "http://admin.test", club: "http://club.test" },
} as unknown as ServerEnv;
const server = () => serverApi({ env: { ...env, backendUrl: backend.url }, site: "admin", ip: "203.0.113.9" });
// what reaches the browser has been through React's serializer, not handed over by reference
const sent = (state: DehydratedState) => structuredClone(state);
// screens sit in the app's own QueryProvider, so staleness is judged as it is there
const paths = () => backend.calls.map((c) => `${c.path}${c.query.size ? `?${c.query}` : ""}`);

beforeEach(() => {
  backend.reset();
  backend.on("GET /api/admin/branches", { status: 200, body: { branches: BRANCHES } });
  backend.on("GET /api/public/clock", { status: 200, body: { now: "2026-12-12T02:40:00.000Z" } });
  backend.on("GET /api/admin/board", (call) => ({ status: 200, body: board(call.query.get("date")!) }));
  backend.on("GET /api/admin/jobs", { status: 200, body: { jobs: [job], nextCursor: null } });
});

describe("the board read on the server", () => {
  it("lands where the board looks, so the browser asks for nothing until the next poll", async () => {
    const state = await prefetched(boardFill(server(), { branch: SA }));
    expect(paths().sort()).toEqual([
      `/api/admin/board?branchId=${SA}&date=${DAY}`,
      "/api/admin/branches",
      "/api/public/clock",
    ]);
    backend.reset();
    backend.on("GET /api/admin/board", (call) => ({ status: 200, body: board(call.query.get("date")!) }));

    renderInApp(
      <QueryProvider>
        <HydrationBoundary state={sent(state)}>
          <BoardScreen branch={SA} />
        </HydrationBoundary>
      </QueryProvider>,
    );
    // drawn straight away, from what the server read
    expect(screen.getByText("WXY 1234")).toBeTruthy();
    await new Promise((r) => setTimeout(r, 500));
    expect(paths()).toEqual([]);

    // and it still polls
    await waitFor(() => expect(paths()).toEqual([`/api/admin/board?branchId=${SA}&date=${DAY}`]));
  });

  it("reads the asked day too when the board lets the day be picked", async () => {
    const state = await prefetched(boardFill(server(), { date: "2026-12-13" }));
    expect(paths()).toContain(`/api/admin/board?branchId=${KD}&date=2026-12-13`);
    backend.reset();

    renderInApp(
      <QueryProvider>
        <HydrationBoundary state={sent(state)}>
          <BoardScreen date="2026-12-13" />
        </HydrationBoundary>
      </QueryProvider>,
    );
    expect(screen.getByText("WXY 1234")).toBeTruthy();
    await new Promise((r) => setTimeout(r, 500));
    expect(paths()).toEqual([]);
  });

  it("goes without when the backend is slow, and the browser reads it instead", async () => {
    backend.on("GET /api/admin/branches", async () => {
      await new Promise((r) => setTimeout(r, 5000));
      return { status: 200, body: { branches: BRANCHES } };
    });
    const started = Date.now();
    const state = await prefetched(boardFill(server(), {}), 300);
    expect(Date.now() - started).toBeLessThan(3000);
    // whatever came in time is kept, but never the branches or a board
    expect(state.queries.map((q) => q.queryKey[0])).not.toContain("admin");
    expect(state.queries.map((q) => q.queryKey[0])).not.toContain("board");

    backend.on("GET /api/admin/branches", { status: 200, body: { branches: BRANCHES } });
    renderInApp(
      <QueryProvider>
        <HydrationBoundary state={sent(state)}>
          <BoardScreen />
        </HydrationBoundary>
      </QueryProvider>,
    );
    expect(await screen.findByText("WXY 1234")).toBeTruthy();
  });

  it("leaves a refused read for the browser to show", async () => {
    backend.on("GET /api/admin/board", problemReply("forbidden", 403));
    const state = await prefetched(boardFill(server(), {}));
    expect(state.queries.map((q) => q.queryKey.join(" ")).sort()).toEqual(["admin branches", "clock"]);
  });
});

describe("the Jobs list read on the server", () => {
  it("fills the list's first page, so the browser asks for nothing", async () => {
    const filter = { branch: SA, step: "in_progress" as const, q: "civic" };
    const state = await prefetched(jobsFill(server(), filter));
    expect(paths()).toEqual(["/api/admin/branches", `/api/admin/jobs?branchId=${SA}&step=in_progress&q=civic`]);
    backend.reset();

    renderInApp(
      <QueryProvider>
        <HydrationBoundary state={sent(state)}>
          <JobsScreen filter={filter} />
        </HydrationBoundary>
      </QueryProvider>,
    );
    expect(screen.getByText("JB1001")).toBeTruthy();
    await new Promise((r) => setTimeout(r, 500));
    expect(paths()).toEqual([]);
  });
});

describe("the Member home read on the server", () => {
  it("fills the home, the Tier and the next visit's QR, so the browser asks for nothing", async () => {
    backend.on("GET /api/club/home", { status: 200, body: homeBody({ nextVisit: NEXT_VISIT }) });
    backend.on("GET /api/club/tier", { status: 200, body: tierBody() });
    backend.on("GET /api/club/bookings/{id}/qr", {
      status: 200,
      body: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>',
      headers: { "content-type": "image/svg+xml; charset=utf-8" },
    });
    const club = serverApi({ env: { ...env, backendUrl: backend.url }, site: "club", ip: "203.0.113.9" });
    const state = await prefetched(clubHomeFill(club));
    expect(paths().sort()).toEqual([`/api/club/bookings/${NEXT_VISIT.id}/qr`, "/api/club/home", "/api/club/tier"]);
    backend.reset();

    renderInApp(
      <QueryProvider>
        <HydrationBoundary state={sent(state)}>
          <MemberHome />
        </HydrationBoundary>
      </QueryProvider>,
    );
    expect(screen.getByRole("region", { name: "Points" })).toBeTruthy();
    expect(screen.getByRole("img", { name: `Check-in QR for ${NEXT_VISIT.code}` })).toBeTruthy();
    await new Promise((r) => setTimeout(r, 500));
    expect(paths()).toEqual([]);
  });
});
