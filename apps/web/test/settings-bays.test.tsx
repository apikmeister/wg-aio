// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BaysSettings } from "@/components/admin/settings/bays";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import {
  BRANCHES,
  CHERAS,
  KD,
  choose,
  chosen,
  itHoldsItsFieldsWhileSaving,
  itShowsTheStandardStates,
  press,
  sid,
  typeInto,
} from "./support/settings";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/settings/bays" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const READ = "GET /api/admin/settings/bays";
const SAVE = "PUT /api/admin/settings/bays";
const FORM = "Bays";

const bay = (n: number, branchId: string, code: string, type: string) => ({
  id: sid(700 + n),
  branchId,
  code,
  type,
  active: true,
});
const BAYS = [
  bay(1, CHERAS.id, "W1", "wash"),
  bay(2, CHERAS.id, "G1", "general"),
  bay(3, CHERAS.id, "F1", "film"),
  bay(4, KD.id, "G1", "general"),
];

const form = () => screen.findByRole("form", { name: FORM });
const table = (f: HTMLElement, branch: string) => within(f).getByRole("table", { name: `Bays at ${branch}` });
const code = (scope: HTMLElement, n: number) =>
  within(scope).getByRole("textbox", { name: `Bay ${n} code` }) as HTMLInputElement;
const active = (scope: HTMLElement, n: number) =>
  within(scope).getByRole("checkbox", { name: `Bay ${n} active` }) as HTMLInputElement;

beforeEach(() => {
  backend.reset();
  backend.on(READ, { status: 200, body: { branches: BRANCHES, bays: BAYS } });
});

describe("Bays settings", () => {
  it("lists one Branch's Bays at a time", async () => {
    renderInApp(<BaysSettings />);
    const f = await form();

    const cheras = table(f, "Cheras");
    expect(code(cheras, 1).value).toBe("W1");
    expect(chosen(cheras, "Bay 3 type")).toBe("Film");
    expect(active(cheras, 2).checked).toBe(true);
    expect(within(cheras).queryByRole("textbox", { name: "Bay 4 code" })).toBeNull();

    fireEvent.click(within(f).getByRole("radio", { name: "Kota Damansara" }));
    expect(code(table(f, "Kota Damansara"), 1).value).toBe("G1");
  });

  it("changes, deactivates and adds Bays, never deleting one, with no password", async () => {
    const W2 = sid(799);
    backend.on(SAVE, (call) => {
      const sent = (call.body as { bays: { id: string | null }[] }).bays;
      return { status: 200, body: { bays: sent.map((b) => ({ ...b, id: b.id ?? W2 })) } };
    });
    renderInApp(<BaysSettings />);
    const f = await form();
    expect(within(f).queryByLabelText("Your password")).toBeNull();

    const cheras = table(f, "Cheras");
    await choose(cheras, "Bay 2 type", "Wash");
    fireEvent.click(active(cheras, 3));
    press(f, "Add a Bay");
    typeInto(code(cheras, 4), "w2");
    await choose(cheras, "Bay 4 type", "Wash");
    press(f, "Save changes");

    expect(await screen.findByRole("status", { name: "Changes saved" })).toBeTruthy();
    expect(backend.callsTo(SAVE)[0]?.body).toEqual({
      bays: [
        BAYS[0],
        { ...BAYS[1], type: "wash" },
        { ...BAYS[2], active: false },
        BAYS[3],
        { id: null, branchId: CHERAS.id, code: "W2", type: "wash", active: true },
      ],
    });
    expect(backend.callsTo("POST /api/admin/auth/reauth")).toHaveLength(0);
    expect(code(table(f, "Cheras"), 4).value).toBe("W2");
  });

  it("marks the code the server refused", async () => {
    backend.on(SAVE, problemReply("validation", 400, { errors: [{ path: "bays.1.code", message: "Invalid" }] }));
    renderInApp(<BaysSettings />);
    const f = await form();

    typeInto(code(table(f, "Cheras"), 2), "G-1");
    press(f, "Save changes");

    expect(await within(f).findByText("Check the highlighted details.")).toBeTruthy();
    expect(code(table(f, "Cheras"), 2).getAttribute("aria-invalid")).toBe("true");
    expect(code(table(f, "Cheras"), 1).getAttribute("aria-invalid")).toBeNull();
  });

  it("shows the Branch a refused code belongs to, even when another Branch is picked", async () => {
    backend.on(SAVE, problemReply("validation", 400, { errors: [{ path: "bays.1.code", message: "Invalid" }] }));
    renderInApp(<BaysSettings />);
    const f = await form();

    typeInto(code(table(f, "Cheras"), 2), "G-1");
    fireEvent.click(within(f).getByRole("radio", { name: "Kota Damansara" }));
    press(f, "Save changes");

    expect(await within(f).findByText("Check the highlighted details.")).toBeTruthy();
    expect(code(table(f, "Cheras"), 2).getAttribute("aria-invalid")).toBe("true");
  });

  it.each([
    [
      "bay-in-use",
      "A Bay with Bay time to come can't be deactivated or change type. Move those Bookings first. Nothing changed.",
    ],
    ["bay-code-taken", "Another Bay at this Branch already has that code. Nothing changed."],
    ["unknown-bay", "One of these Bays isn't there any more. Reload the page and try again."],
  ])("says why the server refused with %s", async (slug, words) => {
    backend.on(SAVE, problemReply(slug, 422));
    renderInApp(<BaysSettings />);
    const f = await form();

    typeInto(code(table(f, "Cheras"), 1), "W9");
    press(f, "Save changes");
    expect(await within(f).findByText(words)).toBeTruthy();
  });

  it("says when a Branch has no Bays yet, and still lets one be added", async () => {
    backend.on(READ, { status: 200, body: { branches: BRANCHES, bays: BAYS.slice(0, 3) } });
    renderInApp(<BaysSettings />);
    const f = await form();

    fireEvent.click(within(f).getByRole("radio", { name: "Kota Damansara" }));
    expect(within(f).getByText("No Bays at this Branch yet.")).toBeTruthy();
    press(f, "Add a Bay");
    expect(code(table(f, "Kota Damansara"), 1).value).toBe("");
  });

  itHoldsItsFieldsWhileSaving(
    () => backend,
    SAVE,
    () => <BaysSettings />,
    FORM,
    (f) => typeInto(code(table(f, "Cheras"), 1), "W9"),
  );

  itShowsTheStandardStates(
    () => backend,
    READ,
    () => <BaysSettings />,
    FORM,
  );
});
