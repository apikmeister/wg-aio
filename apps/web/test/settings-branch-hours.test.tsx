// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BranchHoursSettings } from "@/components/admin/settings/branch-hours";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import {
  BRANCHES,
  CHERAS,
  KD,
  itHoldsItsFieldsWhileSaving,
  itShowsTheStandardStates,
  press,
  typeInto,
} from "./support/settings";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  usePathname: () => "/settings/branch-hours",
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

const READ = "GET /api/admin/settings/branch-hours";
const SAVE = "PUT /api/admin/settings/branch-hours";
const FORM = "Branch hours";

const week = (branchId: string, open: (weekday: number) => [string, string] | null) =>
  Array.from({ length: 7 }, (_, weekday) => {
    const h = open(weekday);
    return { branchId, weekday, opensAt: h?.[0] ?? null, closesAt: h?.[1] ?? null };
  });
const HOURS = [
  ...week(CHERAS.id, () => ["10:00", "21:00"]),
  ...week(KD.id, (d) => (d === 0 ? null : ["09:30", "18:00"])),
];

const form = () => screen.findByRole("form", { name: FORM });
const time = (scope: HTMLElement, label: string) => within(scope).getByLabelText(label) as HTMLInputElement;
const openBox = (scope: HTMLElement, day: string) =>
  within(scope).getByRole("checkbox", { name: `Open on ${day}` }) as HTMLInputElement;

beforeEach(() => {
  backend.reset();
  backend.on(READ, { status: 200, body: { branches: BRANCHES, hours: HOURS } });
});

describe("Branch hours settings", () => {
  it("shows one Branch's week at a time, closed days unticked", async () => {
    renderInApp(<BranchHoursSettings />);
    const f = await form();

    const cheras = within(f).getByRole("table", { name: "Opening hours at Cheras" });
    expect(time(cheras, "Opens on Monday").value).toBe("10:00");
    expect(time(cheras, "Closes on Monday").value).toBe("21:00");
    expect(openBox(cheras, "Sunday").checked).toBe(true);
    // the column heading hides on a phone, so each box says "Open" beside it there
    const sunday = openBox(cheras, "Sunday").closest("tr")!;
    expect(within(sunday).getByText("Open").getAttribute("aria-hidden")).toBe("true");

    fireEvent.click(within(f).getByRole("radio", { name: "Kota Damansara" }));
    const kd = within(f).getByRole("table", { name: "Opening hours at Kota Damansara" });
    expect(time(kd, "Opens on Monday").value).toBe("09:30");
    expect(openBox(kd, "Sunday").checked).toBe(false);
    expect(within(kd).queryByLabelText("Opens on Sunday")).toBeNull();
  });

  it("sends every Branch's week with the changed days, with no password", async () => {
    backend.on(SAVE, (call) => ({ status: 200, body: call.body }));
    renderInApp(<BranchHoursSettings />);
    const f = await form();
    expect(within(f).queryByLabelText("Your password")).toBeNull();

    const cheras = within(f).getByRole("table", { name: "Opening hours at Cheras" });
    typeInto(time(cheras, "Closes on Monday"), "20:00");
    fireEvent.click(openBox(cheras, "Tuesday"));

    fireEvent.click(within(f).getByRole("radio", { name: "Kota Damansara" }));
    const kd = within(f).getByRole("table", { name: "Opening hours at Kota Damansara" });
    fireEvent.click(openBox(kd, "Sunday"));
    typeInto(time(kd, "Opens on Sunday"), "10:00");
    typeInto(time(kd, "Closes on Sunday"), "16:00");
    press(f, "Save changes");

    expect(await screen.findByRole("status", { name: "Changes saved" })).toBeTruthy();
    const changed = HOURS.map((h) =>
      h.branchId === CHERAS.id && h.weekday === 1
        ? { ...h, closesAt: "20:00" }
        : h.branchId === CHERAS.id && h.weekday === 2
          ? { ...h, opensAt: null, closesAt: null }
          : h.branchId === KD.id && h.weekday === 0
            ? { ...h, opensAt: "10:00", closesAt: "16:00" }
            : h,
    );
    expect(backend.callsTo(SAVE)[0]?.body).toEqual({ hours: changed });
    expect(backend.callsTo("POST /api/admin/auth/reauth")).toHaveLength(0);
  });

  it("marks the time the server refused", async () => {
    backend.on(
      SAVE,
      problemReply("validation", 400, { errors: [{ path: "hours.1.closesAt", message: "Closes before it opens" }] }),
    );
    renderInApp(<BranchHoursSettings />);
    const f = await form();

    const cheras = within(f).getByRole("table", { name: "Opening hours at Cheras" });
    typeInto(time(cheras, "Closes on Monday"), "08:00");
    press(f, "Save changes");

    expect(await within(f).findByText("Check the highlighted details.")).toBeTruthy();
    expect(time(cheras, "Closes on Monday").getAttribute("aria-invalid")).toBe("true");
    expect(time(cheras, "Opens on Monday").getAttribute("aria-invalid")).toBeNull();
  });

  it("shows the Branch a refused time belongs to, even when another Branch is picked", async () => {
    backend.on(
      SAVE,
      problemReply("validation", 400, { errors: [{ path: "hours.1.closesAt", message: "Closes before it opens" }] }),
    );
    renderInApp(<BranchHoursSettings />);
    const f = await form();

    typeInto(time(within(f).getByRole("table", { name: "Opening hours at Cheras" }), "Closes on Monday"), "08:00");
    fireEvent.click(within(f).getByRole("radio", { name: "Kota Damansara" }));
    press(f, "Save changes");

    expect(await within(f).findByText("Check the highlighted details.")).toBeTruthy();
    const cheras = within(f).getByRole("table", { name: "Opening hours at Cheras" });
    expect(time(cheras, "Closes on Monday").getAttribute("aria-invalid")).toBe("true");
  });

  it("shows a weekday with no stored hours as closed, and saves it once opened", async () => {
    const someDays = HOURS.filter((h) => h.branchId === CHERAS.id || [1, 2, 3].includes(h.weekday));
    backend.on(READ, { status: 200, body: { branches: BRANCHES, hours: someDays } });
    backend.on(SAVE, (call) => ({ status: 200, body: call.body }));
    renderInApp(<BranchHoursSettings />);
    const f = await form();

    fireEvent.click(within(f).getByRole("radio", { name: "Kota Damansara" }));
    const kd = within(f).getByRole("table", { name: "Opening hours at Kota Damansara" });
    expect(openBox(kd, "Saturday").checked).toBe(false);
    expect(openBox(kd, "Sunday").checked).toBe(false);
    fireEvent.click(openBox(kd, "Saturday"));
    typeInto(time(kd, "Opens on Saturday"), "10:00");
    typeInto(time(kd, "Closes on Saturday"), "14:00");
    press(f, "Save changes");

    expect(await screen.findByRole("status", { name: "Changes saved" })).toBeTruthy();
    const sent = (backend.callsTo(SAVE)[0]?.body as { hours: typeof HOURS }).hours;
    expect(sent).toHaveLength(14);
    expect(sent).toEqual(
      expect.arrayContaining([
        ...someDays,
        { branchId: KD.id, weekday: 6, opensAt: "10:00", closesAt: "14:00" },
        ...[0, 4, 5].map((weekday) => ({ branchId: KD.id, weekday, opensAt: null, closesAt: null })),
      ]),
    );
  });

  it("says when a Branch isn't there any more", async () => {
    backend.on(SAVE, problemReply("unknown-branch", 422));
    renderInApp(<BranchHoursSettings />);
    const f = await form();

    typeInto(time(within(f).getByRole("table", { name: "Opening hours at Cheras" }), "Closes on Monday"), "20:00");
    press(f, "Save changes");
    expect(
      await within(f).findByText("One of these Branches isn't there any more. Reload the page and try again."),
    ).toBeTruthy();
  });

  it("says when there's no Branch yet", async () => {
    backend.on(READ, { status: 200, body: { branches: [], hours: [] } });
    renderInApp(<BranchHoursSettings />);
    expect(await screen.findByText("No Branches yet.")).toBeTruthy();
  });

  it("names the days in Bahasa Melayu too", async () => {
    renderInApp(<BranchHoursSettings />, "ms");
    const f = await screen.findByRole("form", { name: "Waktu Cawangan" });
    expect(within(f).getByRole("checkbox", { name: "Buka pada Isnin" })).toBeTruthy();
  });

  itHoldsItsFieldsWhileSaving(
    () => backend,
    SAVE,
    () => <BranchHoursSettings />,
    FORM,
    (f) =>
      typeInto(time(within(f).getByRole("table", { name: "Opening hours at Cheras" }), "Closes on Monday"), "20:00"),
  );

  itShowsTheStandardStates(
    () => backend,
    READ,
    () => <BranchHoursSettings />,
    FORM,
  );
});
