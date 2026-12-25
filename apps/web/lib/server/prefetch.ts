import "server-only";
import { QueryClient, dehydrate } from "@tanstack/react-query";
import type { DehydratedState } from "@tanstack/react-query";
import { HOME_KEY, TIER_KEY, qrKey } from "@/lib/club";
import { BRANCHES_KEY, CLOCK_KEY, boardKey, isDay, mytDay } from "@/lib/board";
import { jobsPageKey } from "@/lib/job-filter";
import type { JobFilter } from "@/lib/job-filter";
import type { serverApi } from "@/lib/server/api";

type Backend = ReturnType<typeof serverApi>;
type Fill = (qc: QueryClient, signal: AbortSignal) => Promise<unknown>;

// past this the page goes out without the data and the browser asks for it as before
const BUDGET_MS = 1500;

// reads made while the page is drawn, handed to the browser's queries so it doesn't make them again
export async function prefetched(fill: Fill, budgetMs = BUDGET_MS): Promise<DehydratedState> {
  const qc = new QueryClient();
  const ctrl = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      ctrl.abort();
      resolve();
    }, budgetMs);
  });
  // a failed read is left for the browser, which shows its own error
  await Promise.race([fill(qc, ctrl.signal).catch(() => {}), late]);
  clearTimeout(timer);
  return dehydrate(qc);
}

const keep =
  (qc: QueryClient, key: readonly unknown[]) =>
  <T>({ data }: { data?: T }) => {
    if (data !== undefined) qc.setQueryData(key, data);
    return data;
  };

async function branchesAndClock(api: Backend, qc: QueryClient, signal: AbortSignal) {
  // each kept as it comes, so a slow one doesn't lose the other
  const [branches, clock] = await Promise.all([
    api.GET("/api/admin/branches", { signal }).then(keep(qc, BRANCHES_KEY)),
    api.GET("/api/public/clock", { signal }).then(keep(qc, CLOCK_KEY)),
  ]);
  return { branches: branches?.branches, now: clock?.now };
}

// what BoardScreen asks for first: the branches, the clock, then today's board (and the asked day's)
export const boardFill =
  (api: Backend, asked: { branch?: string | undefined; date?: string | undefined }): Fill =>
  async (qc, signal) => {
    const { branches, now } = await branchesAndClock(api, qc, signal);
    const branch = branches?.find((b) => b.id === asked.branch) ?? branches?.[0];
    if (!branch || !now) return;
    const day = async (date: string) => {
      const { data } = await api.GET("/api/admin/board", { params: { query: { branchId: branch.id, date } }, signal });
      if (data) qc.setQueryData(boardKey(branch.id, date), data);
      return data;
    };
    const today = mytDay(now);
    const first = await day(today);
    if (first?.pickDay && isDay(asked.date) && asked.date !== today) await day(asked.date);
  };

// what JobsScreen asks for first: the branches, then the first page of the filtered list
export const jobsFill =
  (api: Backend, asked: JobFilter): Fill =>
  async (qc, signal) => {
    const { data } = await api.GET("/api/admin/branches", { signal });
    if (!data) return;
    qc.setQueryData(BRANCHES_KEY, data);
    const branch = data.branches.find((b) => b.id === asked.branch) ?? data.branches[0];
    if (!branch) return;
    const { step, from, to, q } = asked;
    const page = await api.GET("/api/admin/jobs", {
      params: {
        query: {
          branchId: branch.id,
          ...(step ? { step } : {}),
          ...(from ? { from } : {}),
          ...(to ? { to } : {}),
          ...(q ? { q } : {}),
        },
      },
      signal,
    });
    if (page.data) qc.setQueryData(jobsPageKey(branch.id, asked), { pages: [page.data], pageParams: [undefined] });
  };

// what MemberHome asks for first: the home and the tier, then the next visit's check-in QR
export const clubHomeFill =
  (api: Backend): Fill =>
  async (qc, signal) => {
    const [home] = await Promise.all([
      api.GET("/api/club/home", { signal }).then(keep(qc, HOME_KEY)),
      api.GET("/api/club/tier", { signal }).then(keep(qc, TIER_KEY)),
    ]);
    const visit = home?.nextVisit;
    if (!visit) return;
    const qr = await api.GET("/api/club/bookings/{bookingId}/qr", {
      params: { path: { bookingId: visit.id } },
      parseAs: "text",
      signal,
    });
    if (qr.data) qc.setQueryData(qrKey(visit.id), qr.data);
  };
