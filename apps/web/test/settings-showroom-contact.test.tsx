// @vitest-environment jsdom
import { screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsScreen } from "@/components/admin/settings/settings-screen";
import { ShowroomContactSettings } from "@/components/admin/settings/showroom-contact";
import { isGroup, sidebarFor } from "@/lib/nav";
import type { StaffRole } from "@/lib/nav";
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

const READ = "GET /api/admin/settings/showroom-contact";
const SAVE = "PUT /api/admin/settings/showroom-contact";
const FORM = "Showroom contact";
const CONTACT = {
  phone: "+601100000505",
  address: { en: "Lot 5, Jalan Kereta, 47810 Petaling Jaya" },
  mapUrl: "https://maps.example.com/?q=Lot+5",
};

const form = () => screen.findByRole("form", { name: FORM });
const field = (scope: HTMLElement, name: string) => within(scope).getByRole("textbox", { name }) as HTMLInputElement;

beforeEach(() => {
  backend.reset();
  backend.on(READ, { status: 200, body: CONTACT });
});

describe("Showroom contact settings", () => {
  it("shows the contact in use and saves a new one, with no password", async () => {
    backend.on(SAVE, (call) => ({ status: 200, body: { ...(call.body as object), phone: "+601100000606" } }));
    renderInApp(<ShowroomContactSettings />);
    const f = await form();

    expect(screen.getByRole("heading", { level: 1, name: FORM })).toBeTruthy();
    expect(field(f, "Sales mobile number").value).toBe("+601100000505");
    expect(field(f, "Address in English").value).toBe(CONTACT.address.en);
    expect(field(f, "Address in Bahasa Melayu (optional)").value).toBe("");
    expect(field(f, "Map link (optional)").value).toBe(CONTACT.mapUrl);
    expect(within(f).queryByLabelText("Your password")).toBeNull();

    typeInto(field(f, "Sales mobile number"), "011-0000 0606");
    typeInto(field(f, "Address in Bahasa Melayu (optional)"), "Lot 5, Jalan Kereta");
    typeInto(field(f, "Map link (optional)"), "  ");
    press(f, "Save changes");

    expect(await screen.findByRole("status", { name: "Changes saved" })).toBeTruthy();
    expect(backend.callsTo(SAVE)[0]?.body).toEqual({
      phone: "011-0000 0606",
      address: { en: CONTACT.address.en, ms: "Lot 5, Jalan Kereta" },
      mapUrl: null,
    });
    expect(field(f, "Sales mobile number").value).toBe("+601100000606");
    expect(backend.callsTo("POST /api/admin/auth/reauth")).toHaveLength(0);
  });

  it("starts empty before there's a contact", async () => {
    backend.on(READ, { status: 200, body: { phone: null, address: null, mapUrl: null } });
    renderInApp(<ShowroomContactSettings />);
    const f = await form();

    expect(field(f, "Sales mobile number").value).toBe("");
    expect(field(f, "Address in English").value).toBe("");
    expect(field(f, "Map link (optional)").value).toBe("");
  });

  it("marks the fields the server refused", async () => {
    backend.on(
      SAVE,
      problemReply("validation", 422, {
        errors: [
          { path: "phone", message: "Not a Malaysian mobile number" },
          { path: "mapUrl", message: "Not an https link" },
        ],
      }),
    );
    renderInApp(<ShowroomContactSettings />);
    const f = await form();

    typeInto(field(f, "Sales mobile number"), "03-1234 5678");
    typeInto(field(f, "Map link (optional)"), "http://maps.example.com/");
    press(f, "Save changes");

    expect(await within(f).findByText("Check the highlighted details.")).toBeTruthy();
    expect(field(f, "Sales mobile number").getAttribute("aria-invalid")).toBe("true");
    expect(field(f, "Map link (optional)").getAttribute("aria-invalid")).toBe("true");
    expect(field(f, "Address in English").getAttribute("aria-invalid")).toBeNull();
  });

  it("reads in 中文 too", async () => {
    renderInApp(<ShowroomContactSettings />, "zh-CN");
    expect(await screen.findByRole("form", { name: "展厅联系方式" })).toBeTruthy();
  });

  itHoldsItsFieldsWhileSaving(
    () => backend,
    SAVE,
    () => <ShowroomContactSettings />,
    FORM,
  );

  itShowsTheStandardStates(
    () => backend,
    READ,
    () => <ShowroomContactSettings />,
    FORM,
  );
});

describe("the way to the Showroom contact", () => {
  it("is a card on the Settings page", () => {
    backend.on("GET /api/admin/settings/booking-terms", { status: 200, body: { versions: [] } });
    renderInApp(<SettingsScreen />);
    const more = screen.getByRole("navigation", { name: "More settings" });
    expect(
      within(more)
        .getByRole("link", { name: /Showroom contact/ })
        .getAttribute("href"),
    ).toBe("/settings/showroom-contact");
  });

  it("only the Owner has the Settings page", () => {
    const reaches = (role: StaffRole) =>
      sidebarFor(role)
        .flatMap((e) => (isGroup(e) ? e.items : [e]))
        .some((l) => l.href === "/settings");
    expect(reaches("owner")).toBe(true);
    for (const role of ["branch_manager", "front_desk", "detailer", "sales"] as const) {
      expect(reaches(role)).toBe(false);
    }
  });
});
