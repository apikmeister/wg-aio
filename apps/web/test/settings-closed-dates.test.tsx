// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ClosedDatesSettings } from "@/components/admin/settings/closed-dates";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import {
  CHERAS,
  KD,
  choose,
  itHoldsItsFieldsWhileSaving,
  itShowsTheStandardStates,
  press,
  sid,
  typeInto,
} from "./support/settings";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  usePathname: () => "/settings/closed-dates",
}));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const READ = "GET /api/admin/settings/closed-dates";
const HOLIDAYS = "PUT /api/admin/settings/closed-dates/holidays";
const BRANCH = "PUT /api/admin/settings/closed-dates/branches/{branchId}";
const branchPath = (id: string) => `/api/admin/settings/closed-dates/branches/${id}`;

const adminBranch = (b: typeof CHERAS) => ({ ...b, doesFilm: true });
const ref = ({ id, code, name }: typeof CHERAS) => ({ id, code, name });

type Kind = "public_holiday" | "branch";
const day = (n: number, date: string, kind: Kind, branch: typeof CHERAS | null, en: string, editable: boolean) => ({
  id: sid(500 + n),
  date,
  kind,
  branch: branch && ref(branch),
  reason: { en },
  editable,
});

const DEEPAVALI = day(1, "2026-11-08", "public_holiday", null, "Deepavali", false);
const CHRISTMAS = day(2, "2026-12-25", "public_holiday", null, "Christmas Day", true);
const FT_DAY = day(3, "2027-02-01", "public_holiday", KD, "Federal Territory Day", true);
const TRAINING = day(4, "2026-12-01", "branch", CHERAS, "Staff training", false);
const RESURFACING = day(5, "2027-01-15", "branch", CHERAS, "Floor resurfacing", true);
const WATER = day(6, "2027-01-20", "branch", KD, "Water works", true);

const OWNER_VIEW = [DEEPAVALI, TRAINING, CHRISTMAS, RESURFACING, WATER, FT_DAY];
// a Branch Manager at Cheras: holidays to read, their own Branch to edit
const MANAGER_VIEW = [DEEPAVALI, TRAINING, { ...CHRISTMAS, editable: false }, RESURFACING];

const WARNING =
  "Bookings already made on a newly closed day stay as they are. The Branch should contact those Customers.";

const table = (name: string) => screen.findByRole("table", { name });
const row = (scope: HTMLElement, text: RegExp) =>
  within(scope)
    .getAllByRole("row")
    .find((r) => text.test(r.textContent ?? ""))!;
const scopeForm = (name: string) => screen.findByRole("form", { name });

const openAdd = (form: HTMLElement) => {
  const fold = within(form).getByRole("button", { name: "Close another day" });
  if (fold.getAttribute("aria-expanded") !== "true") fireEvent.click(fold);
};
const addDay = (form: HTMLElement, date: string, reason: string) => {
  openAdd(form);
  typeInto(within(form).getByLabelText("Day to close"), date);
  typeInto(within(form).getByRole("textbox", { name: "Reason in English" }), reason);
  press(form, "Add this day");
};

// the Demo Clock's today is Sat 12 Dec 2026
const CLOCK = { now: "2026-12-12T02:40:00.000Z" };

const serve = (rows: unknown[], branches: (typeof CHERAS)[]) => {
  backend.on(READ, { status: 200, body: { closedDates: rows } });
  backend.on("GET /api/public/clock", { status: 200, body: CLOCK });
  backend.on("GET /api/admin/branches", { status: 200, body: { branches: branches.map(adminBranch) } });
};
type Sent = { date: string; branchId?: string | null; reason: { en: string } };
const branchRef = (id: string | null | undefined) => {
  const b = [CHERAS, KD].find((x) => x.id === id);
  return b ? ref(b) : null;
};
// the server keeps what it's sent, so the list read back afterwards has it
const savesFine = (rows: ReturnType<typeof day>[] = OWNER_VIEW) => {
  let now = rows;
  const keep = (mine: (r: (typeof now)[number]) => boolean, sent: Sent[], kind: Kind, branchId?: string) => {
    now = [
      ...now.filter((r) => !(mine(r) && r.editable)),
      ...sent.map((d, n) => ({
        id: sid(600 + n),
        date: d.date,
        kind,
        branch: branchRef(branchId ?? d.branchId),
        reason: d.reason,
        editable: true,
      })),
    ];
    backend.on(READ, { status: 200, body: { closedDates: now } });
  };
  backend.on(HOLIDAYS, (call) => {
    keep((r) => r.kind === "public_holiday", (call.body as { holidays: Sent[] }).holidays, "public_holiday");
    return { status: 200, body: call.body };
  });
  backend.on(BRANCH, (call) => {
    const branchId = call.path.split("/").pop()!;
    keep(
      (r) => r.kind === "branch" && r.branch?.id === branchId,
      (call.body as { dates: Sent[] }).dates,
      "branch",
      branchId,
    );
    return { status: 200, body: call.body };
  });
};

beforeEach(() => {
  backend.reset();
  serve(OWNER_VIEW, [CHERAS, KD]);
});

describe("Closed dates for the Owner", () => {
  it("saves the public holidays through their own PUT, warning first about a newly closed day", async () => {
    savesFine();
    renderInApp(<ClosedDatesSettings owner />);
    const form = await scopeForm("Public holidays");

    expect(within(form).queryByText(WARNING)).toBeNull();
    openAdd(form);
    typeInto(within(form).getByLabelText("Day to close"), "2027-03-01");
    await choose(form, "Closes", "Cheras");
    typeInto(within(form).getByRole("textbox", { name: "Reason in English" }), "State holiday");
    typeInto(within(form).getByRole("textbox", { name: "Reason in Bahasa Melayu (optional)" }), "Cuti negeri");
    press(form, "Add this day");

    expect(within(form).getByText(WARNING)).toBeTruthy();
    expect(backend.callsTo(HOLIDAYS)).toHaveLength(0);
    press(form, "Save public holidays");

    expect(await within(form).findByRole("status", { name: "Changes saved" })).toBeTruthy();
    expect(backend.callsTo(HOLIDAYS)[0]?.body).toEqual({
      holidays: [
        { date: "2026-12-25", branchId: null, reason: { en: "Christmas Day" } },
        { date: "2027-02-01", branchId: KD.id, reason: { en: "Federal Territory Day" } },
        { date: "2027-03-01", branchId: CHERAS.id, reason: { en: "State holiday", ms: "Cuti negeri" } },
      ],
    });
    expect(backend.callsTo(BRANCH)).toHaveLength(0);
  });

  it("saves one Branch's own closed dates through that Branch's PUT and leaves the rest alone", async () => {
    savesFine();
    renderInApp(<ClosedDatesSettings owner />);
    const kd = await scopeForm("Kota Damansara closed dates");

    fireEvent.click(within(kd).getByRole("button", { name: /^Remove .*20 Jan 2027/ }));
    expect(within(kd).queryByRole("table", { name: "Kota Damansara closed dates" })).toBeNull();
    expect(within(kd).getByText("No closed dates.")).toBeTruthy();
    expect(within(kd).getByText("1 change not saved yet")).toBeTruthy();
    expect(within(kd).getByText("No longer closed")).toBeTruthy();
    expect(within(kd).queryByText(WARNING)).toBeNull();
    press(kd, "Save Kota Damansara closed dates");

    expect(await within(kd).findByRole("status", { name: "Changes saved" })).toBeTruthy();
    const calls = backend.callsTo(BRANCH);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.path).toBe(branchPath(KD.id));
    expect(calls[0]?.body).toEqual({ dates: [] });
    expect(backend.callsTo(HOLIDAYS)).toHaveLength(0);
    await waitFor(() => expect(backend.callsTo(READ).length).toBeGreaterThan(1));
  });

  it("lists the days to come first, soonest first, with the days gone by folded away", async () => {
    serve([...OWNER_VIEW, day(7, "2026-10-20", "public_holiday", null, "Earlier holiday", false)], [CHERAS, KD]);
    renderInApp(<ClosedDatesSettings owner />);

    const holidays = await table("Public holidays");
    const reasons = (scope: HTMLElement) =>
      within(scope)
        .getAllByRole("row")
        .slice(1)
        .map((r) => r.querySelectorAll("td")[2]?.textContent);
    expect(reasons(holidays)).toEqual(["Christmas Day", "Federal Territory Day · Kota Damansara"]);
    expect(within(row(holidays, /Christmas Day/)).getByRole("button", { name: /^Remove/ })).toBeTruthy();
    expect(within(row(holidays, /Federal Territory Day/)).getByText("Kota Damansara")).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Public holidays, past days" })).toBeNull();

    const form = await scopeForm("Public holidays");
    fireEvent.click(within(form).getByRole("button", { name: /Past days \(2\)/ }));
    const past = await table("Public holidays, past days");
    expect(reasons(past)).toEqual(["Deepavali", "Earlier holiday"]);
    expect(within(past).queryAllByRole("button")).toHaveLength(0);
  });

  it("can't edit or remove a day gone by", async () => {
    renderInApp(<ClosedDatesSettings owner />);
    const cheras = await scopeForm("Cheras closed dates");
    expect(within(await table("Cheras closed dates")).queryByText(/Staff training/)).toBeNull();
    expect(
      within(row(await table("Cheras closed dates"), /Floor resurfacing/)).getByRole("button", { name: /^Remove/ }),
    ).toBeTruthy();

    fireEvent.click(within(cheras).getByRole("button", { name: /Past days \(1\)/ }));
    const past = await table("Cheras closed dates, past days");
    expect(within(row(past, /Staff training/)).queryByRole("button")).toBeNull();
  });

  it.each([
    ["already-closed", "That day is already closed there. Nothing changed."],
    ["past-date", "That day has gone by. Days gone by can't be added or changed. Nothing changed."],
  ])("says why the server refused with %s", async (slug, words) => {
    backend.on(BRANCH, problemReply(slug, 422));
    renderInApp(<ClosedDatesSettings owner />);
    const cheras = await scopeForm("Cheras closed dates");

    addDay(cheras, "2026-12-25", "Christmas Day");
    press(cheras, "Save Cheras closed dates");
    expect(await within(cheras).findByText(words)).toBeTruthy();
  });

  it("marks the day the server refused", async () => {
    backend.on(
      BRANCH,
      problemReply("validation", 400, { errors: [{ path: "dates.1.date", message: "Invalid date" }] }),
    );
    renderInApp(<ClosedDatesSettings owner />);
    const cheras = await scopeForm("Cheras closed dates");

    addDay(cheras, "2027-02-28", "Odd day");
    press(cheras, "Save Cheras closed dates");

    expect(await within(cheras).findByText("Check the highlighted details.")).toBeTruthy();
    const list = within(cheras).getByRole("table", { name: "Cheras closed dates" });
    expect(row(list, /Odd day/).getAttribute("aria-invalid")).toBe("true");
    expect(row(list, /Floor resurfacing/).getAttribute("aria-invalid")).toBeNull();
  });

  it("says when nothing is closed yet", async () => {
    serve([], [CHERAS]);
    renderInApp(<ClosedDatesSettings owner />);

    const holidays = await scopeForm("Public holidays");
    expect(within(holidays).getByText("No closed dates.")).toBeTruthy();
    expect(within(await scopeForm("Cheras closed dates")).getByText("No closed dates.")).toBeTruthy();
  });

  itHoldsItsFieldsWhileSaving(
    () => backend,
    HOLIDAYS,
    () => <ClosedDatesSettings owner />,
    "Public holidays",
    (form) => fireEvent.click(within(form).getByRole("button", { name: /^Remove .*25 Dec 2026/ })),
    "Save public holidays",
  );

  itShowsTheStandardStates(
    () => backend,
    READ,
    () => <ClosedDatesSettings owner />,
    "Public holidays",
  );
});

describe("Closed dates for a Branch Manager", () => {
  beforeEach(() => serve(MANAGER_VIEW, [CHERAS]));

  it("shows the public holidays read-only and edits only their own Branch", async () => {
    savesFine(MANAGER_VIEW);
    renderInApp(<ClosedDatesSettings owner={false} />);

    const holidays = await table("Public holidays");
    expect(within(holidays).getByText(/Christmas Day/)).toBeTruthy();
    expect(within(holidays).queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByText("Only the Owner changes public holidays.")).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Public holidays" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save public holidays" })).toBeNull();
    expect(screen.queryByRole("form", { name: "Kota Damansara closed dates" })).toBeNull();

    const cheras = await scopeForm("Cheras closed dates");
    addDay(cheras, "2027-01-29", "Stock take");
    expect(within(cheras).getByText(WARNING)).toBeTruthy();
    press(cheras, "Save Cheras closed dates");

    expect(await within(cheras).findByRole("status", { name: "Changes saved" })).toBeTruthy();
    const calls = backend.callsTo(BRANCH);
    expect(calls[0]?.path).toBe(branchPath(CHERAS.id));
    expect(calls[0]?.body).toEqual({
      dates: [
        { date: "2027-01-15", reason: { en: "Floor resurfacing" } },
        { date: "2027-01-29", reason: { en: "Stock take" } },
      ],
    });
    expect(backend.callsTo(HOLIDAYS)).toHaveLength(0);
  });

  it("reads in Bahasa Melayu too", async () => {
    renderInApp(<ClosedDatesSettings owner={false} />, "ms");
    expect(await screen.findByRole("form", { name: "Tarikh tutup Cheras" })).toBeTruthy();
    expect(screen.getByText("Hanya Pemilik boleh mengubah cuti umum.")).toBeTruthy();
  });
});
