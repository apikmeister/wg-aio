// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RewardsSettings } from "@/components/admin/settings/rewards";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import { CERAMIC, CLEAN, SERVICES, itShowsTheStandardStates, press, sid, typeInto } from "./support/settings";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/settings/rewards" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const READ = "GET /api/admin/settings/rewards";
const SAVE = "PUT /api/admin/settings/rewards";
const FORM = "Rewards catalogue";

const RM20 = {
  id: sid(601),
  company: "wg_detailing",
  name: { en: "RM20 off", ms: "Potongan RM20", "zh-CN": "减 RM20" },
  description: { en: "RM20 off any detailing bill." },
  pointsCost: 500,
  covers: { valueSen: 2000 },
  active: true,
};
const CERAMIC_TOP_UP = {
  id: sid(602),
  company: "wg_detailing",
  name: { en: "Ceramic top-up" },
  description: { en: "One Ceramic Coating top-up." },
  pointsCost: 3000,
  covers: { serviceId: CERAMIC.id },
  active: true,
};
const REWARDS = [RM20, CERAMIC_TOP_UP];

const form = () => screen.findByRole("form", { name: FORM });
const reward = (f: HTMLElement, n: number) => within(f).getByRole("group", { name: `Reward ${n}` });
const text = (scope: HTMLElement, name: string) => within(scope).getByRole("textbox", { name }) as HTMLInputElement;
const number = (scope: HTMLElement, name: string) =>
  within(scope).getByRole("spinbutton", { name }) as HTMLInputElement;
const choice = (scope: HTMLElement, name: string) => within(scope).getByRole("combobox", { name }) as HTMLSelectElement;
const pick = (scope: HTMLElement, name: string, value: string) =>
  fireEvent.change(choice(scope, name), { target: { value } });

beforeEach(() => {
  backend.reset();
  backend.on(READ, { status: 200, body: { services: SERVICES, rewards: REWARDS } });
});

describe("Rewards catalogue settings", () => {
  it("shows each Reward with what its Voucher covers", async () => {
    renderInApp(<RewardsSettings />);
    const f = await form();

    const first = reward(f, 1);
    expect(text(first, "Name in English").value).toBe("RM20 off");
    expect(text(first, "Name in Bahasa Melayu (optional)").value).toBe("Potongan RM20");
    expect(number(first, "Points").value).toBe("500");
    expect(choice(first, "The Voucher covers").value).toBe("value");
    expect(number(first, "Amount off (RM)").value).toBe("20.00");
    expect(choice(first, "Voucher used at").value).toBe("wg_detailing");

    const second = reward(f, 2);
    expect(choice(second, "Service covered").value).toBe(CERAMIC.id);
    expect(within(second).queryByRole("spinbutton", { name: "Amount off (RM)" })).toBeNull();
  });

  it("changes, deactivates and adds Rewards, never deleting one, with no password", async () => {
    const NEW = sid(699);
    backend.on(SAVE, (call) => {
      const sent = (call.body as { rewards: { id: string | null }[] }).rewards;
      return { status: 200, body: { rewards: sent.map((r) => ({ ...r, id: r.id ?? NEW })) } };
    });
    renderInApp(<RewardsSettings />);
    const f = await form();
    expect(within(f).queryByLabelText("Your password")).toBeNull();

    typeInto(number(reward(f, 1), "Points"), "600");
    fireEvent.click(within(reward(f, 2)).getByRole("checkbox", { name: "Active" }));
    press(f, "Add a Reward");
    const added = reward(f, 3);
    typeInto(text(added, "Name in English"), "Free Clean");
    typeInto(text(added, "Description in English"), "One Clean on us.");
    typeInto(number(added, "Points"), "800");
    pick(added, "The Voucher covers", "service");
    pick(added, "Service covered", CLEAN.id);
    press(f, "Save changes");

    expect(await screen.findByRole("status", { name: "Changes saved" })).toBeTruthy();
    expect(backend.callsTo(SAVE)[0]?.body).toEqual({
      rewards: [
        { ...RM20, pointsCost: 600 },
        { ...CERAMIC_TOP_UP, active: false },
        {
          id: null,
          company: "wg_detailing",
          name: { en: "Free Clean" },
          description: { en: "One Clean on us." },
          pointsCost: 800,
          covers: { serviceId: CLEAN.id },
          active: true,
        },
      ],
    });
    expect(backend.callsTo("POST /api/admin/auth/reauth")).toHaveLength(0);
  });

  it("marks the field the server refused", async () => {
    backend.on(
      SAVE,
      problemReply("validation", 400, { errors: [{ path: "rewards.1.covers.valueSen", message: "Too small" }] }),
    );
    renderInApp(<RewardsSettings />);
    const f = await form();

    pick(reward(f, 2), "The Voucher covers", "value");
    typeInto(number(reward(f, 2), "Amount off (RM)"), "0");
    press(f, "Save changes");

    expect(await within(f).findByText("Check the highlighted details.")).toBeTruthy();
    expect(number(reward(f, 2), "Amount off (RM)").getAttribute("aria-invalid")).toBe("true");
    expect(number(reward(f, 2), "Points").getAttribute("aria-invalid")).toBeNull();
  });

  it("shows why a Reward a Voucher came from keeps its name, cover and company", async () => {
    backend.on(SAVE, problemReply("reward-issued", 422));
    renderInApp(<RewardsSettings />);
    const f = await form();

    typeInto(text(reward(f, 1), "Name in English"), "RM25 off");
    typeInto(number(reward(f, 2), "Points"), "3500");
    press(f, "Save changes");

    expect(
      await within(f).findByText(
        "A Voucher has been got from a Reward you changed, so its name, what it covers and where it's used stay as they are. Nothing changed.",
      ),
    ).toBeTruthy();
    const first = reward(f, 1);
    expect(
      within(first).getByText(
        "A Voucher has been got from this Reward, so its name, what it covers and where it's used stay as they are. Deactivate it and add a new Reward instead.",
      ),
    ).toBeTruthy();
    expect(text(first, "Name in English").getAttribute("aria-invalid")).toBe("true");
    expect(number(first, "Points").getAttribute("aria-invalid")).toBeNull();
    expect(within(reward(f, 2)).queryByText(/Deactivate it and add a new Reward instead/)).toBeNull();
  });

  it.each([
    ["unknown-reward", "One of these Rewards isn't there any more. Reload the page and try again."],
    ["unknown-service", "A Service one of these Rewards covers isn't there any more. Reload the page and try again."],
    ["unknown-company", "That company isn't there any more. Reload the page and try again."],
  ])("says why the server refused with %s", async (slug, words) => {
    backend.on(SAVE, problemReply(slug, 422));
    renderInApp(<RewardsSettings />);
    const f = await form();

    press(f, "Save changes");
    expect(await within(f).findByText(words)).toBeTruthy();
  });

  it("says when there's no Reward yet, and lets the first be added", async () => {
    backend.on(READ, { status: 200, body: { services: SERVICES, rewards: [] } });
    renderInApp(<RewardsSettings />);
    const f = await form();

    expect(within(f).getByText("No Rewards yet")).toBeTruthy();
    expect(within(f).queryByRole("button", { name: "Save changes" })).toBeNull();
    press(f, "Add a Reward");
    expect(text(reward(f, 1), "Name in English").value).toBe("");
  });

  itShowsTheStandardStates(
    () => backend,
    READ,
    () => <RewardsSettings />,
    FORM,
  );
});
