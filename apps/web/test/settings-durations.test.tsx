// @vitest-environment jsdom
import { screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DurationsSettings } from "@/components/admin/settings/rates";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import {
  CERAMIC,
  CLEAN,
  SERVICES,
  itHoldsItsFieldsWhileSaving,
  itShowsTheStandardStates,
  press,
  typeInto,
} from "./support/settings";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  usePathname: () => "/settings/durations",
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

const READ = "GET /api/admin/settings/durations";
const SAVE = "PUT /api/admin/settings/durations";
const FORM = "Durations per Size Class";

const RATES = [
  { serviceId: CLEAN.id, sizeClass: "S", durationMin: 60 },
  { serviceId: CLEAN.id, sizeClass: "M", durationMin: 75 },
  { serviceId: CERAMIC.id, sizeClass: "S", durationMin: 480 },
  { serviceId: CERAMIC.id, sizeClass: "M", durationMin: 540 },
];

const form = () => screen.findByRole("form", { name: FORM });
const cell = (scope: HTMLElement, name: string) => within(scope).getByRole("spinbutton", { name }) as HTMLInputElement;

beforeEach(() => {
  backend.reset();
  backend.on(READ, { status: 200, body: { services: SERVICES, rates: RATES } });
});

describe("Durations per Size Class settings", () => {
  it("shows each duration in minutes and saves them all, with no password", async () => {
    backend.on(SAVE, (call) => ({ status: 200, body: call.body }));
    renderInApp(<DurationsSettings />);
    const f = await form();

    expect(cell(f, "Clean, Size Class M (minutes)").value).toBe("75");
    expect(within(f).queryByLabelText("Your password")).toBeNull();

    typeInto(cell(f, "Ceramic Coating, Size Class S (minutes)"), "450");
    press(f, "Save changes");

    expect(await screen.findByRole("status", { name: "Changes saved" })).toBeTruthy();
    expect(backend.callsTo(SAVE)[0]?.body).toEqual({
      rates: RATES.map((r) => (r.serviceId === CERAMIC.id && r.sizeClass === "S" ? { ...r, durationMin: 450 } : r)),
    });
    expect(backend.callsTo("POST /api/admin/auth/reauth")).toHaveLength(0);
  });

  it("marks the duration the server refused", async () => {
    backend.on(
      SAVE,
      problemReply("validation", 400, { errors: [{ path: "rates.1.durationMin", message: "Too big" }] }),
    );
    renderInApp(<DurationsSettings />);
    const f = await form();

    typeInto(cell(f, "Clean, Size Class M (minutes)"), "99999");
    press(f, "Save changes");

    expect(await within(f).findByText("Check the highlighted details.")).toBeTruthy();
    expect(cell(f, "Clean, Size Class M (minutes)").getAttribute("aria-invalid")).toBe("true");
  });

  it("says when a Service isn't priced by Size Class any more", async () => {
    backend.on(SAVE, problemReply("unknown-rate", 422));
    renderInApp(<DurationsSettings />);
    const f = await form();

    typeInto(cell(f, "Clean, Size Class M (minutes)"), "80");
    press(f, "Save changes");
    expect(
      await within(f).findByText(
        "One of these Services isn't priced by Size Class any more. Reload the page and try again.",
      ),
    ).toBeTruthy();
  });

  it("says when no Service is priced by Size Class", async () => {
    backend.on(READ, { status: 200, body: { services: [], rates: [] } });
    renderInApp(<DurationsSettings />);
    expect(await screen.findByText("No Service is priced by Size Class yet.")).toBeTruthy();
  });

  itHoldsItsFieldsWhileSaving(
    () => backend,
    SAVE,
    () => <DurationsSettings />,
    FORM,
    (f) => typeInto(cell(f, "Clean, Size Class M (minutes)"), "80"),
  );

  itShowsTheStandardStates(
    () => backend,
    READ,
    () => <DurationsSettings />,
    FORM,
  );
});
