// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BranchServicesSettings } from "@/components/admin/settings/branch-services";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import {
  BRANCHES,
  CERAMIC,
  CHERAS,
  CLEAN,
  KD,
  SERVICES,
  itHoldsItsFieldsWhileSaving,
  itShowsTheStandardStates,
  press,
} from "./support/settings";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  usePathname: () => "/settings/branch-services",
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

const READ = "GET /api/admin/settings/branch-services";
const SAVE = "PUT /api/admin/settings/branch-services";
const FORM = "Services each Branch offers";

const OFFERS = [
  { branchId: CHERAS.id, serviceIds: [CLEAN.id, CERAMIC.id] },
  { branchId: KD.id, serviceIds: [CLEAN.id] },
];

const form = () => screen.findByRole("form", { name: FORM });
const offered = (f: HTMLElement, branch: string) => within(f).getByRole("group", { name: `Services at ${branch}` });
const tick = (scope: HTMLElement, name: string) => within(scope).getByRole("checkbox", { name }) as HTMLInputElement;

beforeEach(() => {
  backend.reset();
  backend.on(READ, { status: 200, body: { branches: BRANCHES, services: SERVICES, offers: OFFERS } });
});

describe("Services each Branch offers settings", () => {
  it("ticks the Services each Branch offers", async () => {
    renderInApp(<BranchServicesSettings />);
    const f = await form();

    expect(tick(offered(f, "Cheras"), "Ceramic Coating").checked).toBe(true);
    fireEvent.click(within(f).getByRole("radio", { name: "Kota Damansara" }));
    expect(tick(offered(f, "Kota Damansara"), "Clean").checked).toBe(true);
    expect(tick(offered(f, "Kota Damansara"), "Ceramic Coating").checked).toBe(false);
  });

  it("sends exactly what each Branch offers, with no password", async () => {
    backend.on(SAVE, (call) => ({ status: 200, body: call.body }));
    renderInApp(<BranchServicesSettings />);
    const f = await form();
    expect(within(f).queryByLabelText("Your password")).toBeNull();

    fireEvent.click(tick(offered(f, "Cheras"), "Ceramic Coating"));
    fireEvent.click(within(f).getByRole("radio", { name: "Kota Damansara" }));
    fireEvent.click(tick(offered(f, "Kota Damansara"), "Ceramic Coating"));
    press(f, "Save changes");

    expect(await screen.findByRole("status", { name: "Changes saved" })).toBeTruthy();
    expect(backend.callsTo(SAVE)[0]?.body).toEqual({
      offers: [
        { branchId: CHERAS.id, serviceIds: [CLEAN.id] },
        { branchId: KD.id, serviceIds: [CLEAN.id, CERAMIC.id] },
      ],
    });
    expect(backend.callsTo("POST /api/admin/auth/reauth")).toHaveLength(0);
  });

  it("marks the Branch the server refused", async () => {
    backend.on(
      SAVE,
      problemReply("validation", 400, { errors: [{ path: "offers.0.serviceIds", message: "Listed twice" }] }),
    );
    renderInApp(<BranchServicesSettings />);
    const f = await form();

    fireEvent.click(tick(offered(f, "Cheras"), "Ceramic Coating"));
    press(f, "Save changes");
    expect(await within(f).findByText("Check the highlighted details.")).toBeTruthy();
    expect(offered(f, "Cheras").getAttribute("aria-invalid")).toBe("true");
  });

  it.each([
    [
      "service-in-use",
      "A Booking to come still has a Service you took off. Keep it until those Bookings are done. Nothing changed.",
    ],
    ["unknown-service", "One of these Services isn't there any more. Reload the page and try again."],
    ["unknown-branch", "One of these Branches isn't there any more. Reload the page and try again."],
  ])("says why the server refused with %s", async (slug, words) => {
    backend.on(SAVE, problemReply(slug, 422));
    renderInApp(<BranchServicesSettings />);
    const f = await form();

    fireEvent.click(tick(offered(f, "Cheras"), "Ceramic Coating"));
    press(f, "Save changes");
    expect(await within(f).findByText(words)).toBeTruthy();
  });

  it("says when there's no Service to offer yet", async () => {
    backend.on(READ, { status: 200, body: { branches: BRANCHES, services: [], offers: [] } });
    renderInApp(<BranchServicesSettings />);
    expect(await screen.findByText("No Services yet.")).toBeTruthy();
  });

  itHoldsItsFieldsWhileSaving(
    () => backend,
    SAVE,
    () => <BranchServicesSettings />,
    FORM,
    (f) => fireEvent.click(tick(offered(f, "Cheras"), "Ceramic Coating")),
  );

  itShowsTheStandardStates(
    () => backend,
    READ,
    () => <BranchServicesSettings />,
    FORM,
  );
});
