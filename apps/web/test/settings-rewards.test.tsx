// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RewardsSettings } from "@/components/admin/settings/rewards";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";
import {
  CERAMIC,
  CLEAN,
  SERVICES,
  choose,
  chooser,
  chosen,
  itHoldsItsFieldsWhileSaving,
  itShowsTheStandardStates,
  press,
  sid,
  typeInto,
} from "./support/settings";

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
// a Voucher has been got from the RM20 off, none from the top-up
const SERVED = [
  { ...RM20, issued: true },
  { ...CERAMIC_TOP_UP, issued: false },
];
const LOCKED =
  "A Voucher has been got from this Reward, so its name, what it covers and where it's used stay as they are. Deactivate it and add a new Reward instead.";

const form = () => screen.findByRole("form", { name: FORM });
const items = (f: HTMLElement) => within(within(f).getByRole("list", { name: "Rewards" })).getAllByRole("listitem");
const toggle = (f: HTMLElement, n: number) => items(f)[n - 1]!.querySelector("button[aria-expanded]")!;
// one Reward is open at a time: this opens the nth, closing the one before
const reward = (f: HTMLElement, n: number) => {
  if (toggle(f, n).getAttribute("aria-expanded") !== "true") fireEvent.click(toggle(f, n));
  return within(f).getByRole("group", { name: `Reward ${n}` });
};
const text = (scope: HTMLElement, name: string) => within(scope).getByRole("textbox", { name }) as HTMLInputElement;
const number = (scope: HTMLElement, name: string) =>
  within(scope).getByRole("spinbutton", { name }) as HTMLInputElement;

// the server keeps what it's sent, so the list read back afterwards has it, the RM20 off still issued
const savesFine = (newId = sid(699)) =>
  backend.on(SAVE, (call) => {
    const sent = (call.body as { rewards: { id: string | null }[] }).rewards;
    const rewards = sent.map((r) => ({ ...r, id: r.id ?? newId }));
    backend.on(READ, {
      status: 200,
      body: { services: SERVICES, rewards: rewards.map((r) => ({ ...r, issued: r.id === RM20.id })) },
    });
    return { status: 200, body: { rewards } };
  });

beforeEach(() => {
  backend.reset();
  backend.on(READ, { status: 200, body: { services: SERVICES, rewards: SERVED } });
});

describe("Rewards catalogue settings", () => {
  it("lists each Reward on one line, flags the ones missing a language, and opens one at a time", async () => {
    renderInApp(<RewardsSettings />);
    const f = await form();

    expect(within(f).queryByRole("group")).toBeNull();
    const [first, second] = items(f);
    expect(first!.textContent).toContain("RM20 off");
    expect(first!.textContent).toContain("WG Detailing Sdn Bhd · 500 Points · Active");
    // its name is in every language, its description only in English
    expect(within(first!).getByText("Not in Bahasa Melayu yet")).toBeTruthy();
    expect(second!.textContent).toContain("Ceramic top-up");
    expect(within(second!).getByText("Not in 中文 yet")).toBeTruthy();

    reward(f, 1);
    expect(toggle(f, 1).getAttribute("aria-expanded")).toBe("true");
    reward(f, 2);
    expect(toggle(f, 1).getAttribute("aria-expanded")).toBe("false");
    expect(within(f).queryByRole("group", { name: "Reward 1" })).toBeNull();
    expect(within(f).getByRole("group", { name: "Reward 2" })).toBeTruthy();
  });

  it("reads typed Points and ringgit back with their separators, and takes a description on several lines", async () => {
    renderInApp(<RewardsSettings />);
    const f = await form();

    const first = reward(f, 1);
    typeInto(number(first, "Points"), "12000");
    typeInto(number(first, "Amount off (RM)"), "1500");
    expect(within(first).getByText("12,000 Points")).toBeTruthy();
    expect(within(first).getByText("RM 1,500.00")).toBeTruthy();
    expect(toggle(f, 1).textContent).toContain("12,000 Points");
    expect(text(first, "Description in English").tagName).toBe("TEXTAREA");
  });

  it("opens a new Reward as it's added", async () => {
    renderInApp(<RewardsSettings />);
    const f = await form();

    reward(f, 1);
    press(f, "Add a Reward");
    expect(toggle(f, 1).getAttribute("aria-expanded")).toBe("false");
    expect(toggle(f, 3).getAttribute("aria-expanded")).toBe("true");
    expect(toggle(f, 3).textContent).toContain("New Reward");
    expect(text(within(f).getByRole("group", { name: "Reward 3" }), "Name in English").value).toBe("");
  });

  it("shows each Reward with what its Voucher covers", async () => {
    renderInApp(<RewardsSettings />);
    const f = await form();

    const first = reward(f, 1);
    expect(text(first, "Name in English").value).toBe("RM20 off");
    expect(text(first, "Name in Bahasa Melayu (optional)").value).toBe("Potongan RM20");
    expect(number(first, "Points").value).toBe("500");
    expect(chosen(first, "The Voucher covers")).toBe("An amount off the bill");
    expect(number(first, "Amount off (RM)").value).toBe("20.00");
    expect(chosen(first, "Voucher used at")).toBe("WG Detailing Sdn Bhd");

    const second = reward(f, 2);
    expect(chosen(second, "Service covered")).toBe("Ceramic Coating");
    expect(within(second).queryByRole("spinbutton", { name: "Amount off (RM)" })).toBeNull();
  });

  it("changes, deactivates and adds Rewards, never deleting one, with no password", async () => {
    savesFine();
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
    await choose(added, "The Voucher covers", "One Service");
    await choose(added, "Service covered", "Clean");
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

    await choose(reward(f, 2), "The Voucher covers", "An amount off the bill");
    typeInto(number(reward(f, 2), "Amount off (RM)"), "0");
    // another Reward is open when it saves; the refused one opens so its field shows
    reward(f, 1);
    press(f, "Save changes");

    expect(await within(f).findByText("Check the highlighted details.")).toBeTruthy();
    await waitFor(() => expect(toggle(f, 2).getAttribute("aria-expanded")).toBe("true"));
    const refused = within(f).getByRole("group", { name: "Reward 2" });
    expect(number(refused, "Amount off (RM)").getAttribute("aria-invalid")).toBe("true");
    expect(number(refused, "Points").getAttribute("aria-invalid")).toBeNull();
    expect(within(items(f)[1]!).getByText("Check this Reward")).toBeTruthy();
  });

  it("keeps an issued Reward's name, cover and company fixed, while an unissued one can change them", async () => {
    savesFine();
    renderInApp(<RewardsSettings />);
    const f = await form();

    const issued = reward(f, 1);
    expect(within(issued).getByText(LOCKED)).toBeTruthy();
    for (const name of ["Name in English", "Name in Bahasa Melayu (optional)", "Name in 中文 (optional)"]) {
      expect(text(issued, name).disabled).toBe(true);
    }
    expect(chooser(issued, "Voucher used at").disabled).toBe(true);
    expect(chooser(issued, "The Voucher covers").disabled).toBe(true);
    expect(number(issued, "Amount off (RM)").disabled).toBe(true);
    expect(number(issued, "Points").disabled).toBe(false);
    expect(text(issued, "Description in English").disabled).toBe(false);
    typeInto(number(issued, "Points"), "600");

    const open = reward(f, 2);
    expect(within(open).queryByText(LOCKED)).toBeNull();
    typeInto(text(open, "Name in English"), "Ceramic top-up, big cars");
    await choose(open, "The Voucher covers", "An amount off the bill");
    typeInto(number(open, "Amount off (RM)"), "150");
    press(f, "Save changes");

    expect(await screen.findByRole("status", { name: "Changes saved" })).toBeTruthy();
    expect(backend.callsTo(SAVE)[0]?.body).toEqual({
      rewards: [
        { ...RM20, pointsCost: 600 },
        { ...CERAMIC_TOP_UP, name: { en: "Ceramic top-up, big cars" }, covers: { valueSen: 15000 } },
      ],
    });
  });

  it.each([
    [
      "reward-issued",
      "A Voucher has been got from a Reward you changed, so its name, what it covers and where it's used stay as they are. Nothing changed.",
    ],
    ["unknown-reward", "One of these Rewards isn't there any more. Reload the page and try again."],
    ["unknown-service", "A Service one of these Rewards covers isn't there any more. Reload the page and try again."],
    ["unknown-company", "That company isn't there any more. Reload the page and try again."],
  ])("says why the server refused with %s", async (slug, words) => {
    backend.on(SAVE, problemReply(slug, 422));
    renderInApp(<RewardsSettings />);
    const f = await form();

    typeInto(number(reward(f, 1), "Points"), "600");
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

  itHoldsItsFieldsWhileSaving(
    () => backend,
    SAVE,
    () => <RewardsSettings />,
    FORM,
    (f) => typeInto(number(reward(f, 1), "Points"), "600"),
  );

  itShowsTheStandardStates(
    () => backend,
    READ,
    () => <RewardsSettings />,
    FORM,
  );
});
