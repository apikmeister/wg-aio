// @vitest-environment jsdom
import { screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CareReminderSettings } from "@/components/admin/settings/care-reminder";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import { itHoldsItsFieldsWhileSaving, itShowsTheStandardStates, press, typeInto } from "./support/settings";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/settings" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const READ = "GET /api/admin/settings/care-reminder";
const SAVE = "PUT /api/admin/settings/care-reminder";
const FORM = "Care Reminder interval";

const form = () => screen.findByRole("form", { name: FORM });
const months = (scope: HTMLElement) =>
  within(scope).getByRole("spinbutton", { name: "Months after collection" }) as HTMLInputElement;

beforeEach(() => {
  backend.reset();
  backend.on(READ, { status: 200, body: { months: 3 } });
});

describe("Care Reminder interval settings", () => {
  it("shows the interval in use and saves a new one, with no password", async () => {
    backend.on(SAVE, (call) => ({ status: 200, body: call.body }));
    renderInApp(<CareReminderSettings />);
    const f = await form();

    expect(screen.getByRole("heading", { level: 1, name: FORM })).toBeTruthy();
    expect(months(f).value).toBe("3");
    expect(within(f).queryByLabelText("Your password")).toBeNull();

    typeInto(months(f), "6");
    press(f, "Save changes");

    expect(await screen.findByRole("status", { name: "Changes saved" })).toBeTruthy();
    expect(backend.callsTo(SAVE)[0]?.body).toEqual({ months: 6 });
    expect(backend.callsTo("POST /api/admin/auth/reauth")).toHaveLength(0);
  });

  it("marks the number the server refused", async () => {
    backend.on(SAVE, problemReply("validation", 400, { errors: [{ path: "months", message: "Too big" }] }));
    renderInApp(<CareReminderSettings />);
    const f = await form();

    typeInto(months(f), "40");
    press(f, "Save changes");

    expect(await within(f).findByText("Check the highlighted details.")).toBeTruthy();
    expect(months(f).getAttribute("aria-invalid")).toBe("true");
  });

  it("says when another save got in first", async () => {
    backend.on(SAVE, problemReply("conflict", 422));
    renderInApp(<CareReminderSettings />);
    const f = await form();

    typeInto(months(f), "6");
    press(f, "Save changes");
    expect(await within(f).findByText("Another save got in the way. Nothing changed; save again.")).toBeTruthy();
  });

  it("reads in 中文 too", async () => {
    renderInApp(<CareReminderSettings />, "zh-CN");
    expect(await screen.findByRole("form", { name: "保养提醒间隔" })).toBeTruthy();
  });

  itHoldsItsFieldsWhileSaving(
    () => backend,
    SAVE,
    () => <CareReminderSettings />,
    FORM,
    (f) => typeInto(months(f), "6"),
  );

  itShowsTheStandardStates(
    () => backend,
    READ,
    () => <CareReminderSettings />,
    FORM,
  );
});
