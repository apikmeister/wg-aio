import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it } from "vitest";
import { problemReply } from "./fake-backend";
import type { FakeBackend } from "./fake-backend";
import { renderInApp } from "./render";

export const sid = (n: number) => `0193b6c0-0000-7000-8000-${String(n).padStart(12, "0")}`;

export const CHERAS = { id: sid(901), code: "chr", name: { en: "Cheras", ms: "Cheras", "zh-CN": "蕉赖" } };
export const KD = {
  id: sid(902),
  code: "kd",
  name: { en: "Kota Damansara", ms: "Kota Damansara", "zh-CN": "哥打达曼沙拉" },
};
export const BRANCHES = [CHERAS, KD];

export const CLEAN = { id: sid(801), code: "clean", name: { en: "Clean", ms: "Cuci", "zh-CN": "清洗" } };
export const CERAMIC = {
  id: sid(802),
  code: "ceramic",
  name: { en: "Ceramic Coating", ms: "Salutan Seramik", "zh-CN": "陶瓷镀膜" },
};
export const SERVICES = [CLEAN, CERAMIC];

export const PASSWORD = "abcabcabcabc";

export const typeInto = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });
export const press = (scope: HTMLElement, name: string) => fireEvent.click(within(scope).getByRole("button", { name }));

const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// a HeroUI Select's button, read out as what it shows and then its label
export const chooser = (scope: HTMLElement, label: string) =>
  within(scope).getByRole("button", { name: new RegExp(`(^| )${literally(label)}$`) }) as HTMLButtonElement;
export const chosen = (scope: HTMLElement, label: string) => chooser(scope, label).textContent;
export async function choose(scope: HTMLElement, label: string, option: string) {
  fireEvent.click(chooser(scope, label));
  fireEvent.click(await screen.findByRole("option", { name: option }));
}

// loading, the problem with its trace ID and a retry, and the 403 refusal, the same on every area
export function itShowsTheStandardStates(
  backend: () => FakeBackend,
  read: string,
  render: () => ReactNode,
  formName: string,
) {
  it("shows a skeleton while loading, then the problem with its trace ID and a retry that works", async () => {
    backend().on(read, problemReply("internal", 500));
    renderInApp(render());

    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText("Trace ID: trace-0000")).toBeTruthy();

    const before = backend().callsTo(read).length;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(backend().callsTo(read).length).toBe(before + 1));
  });

  it("refuses anyone the server refuses", async () => {
    backend().on(read, problemReply("forbidden", 403));
    renderInApp(render());

    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
    expect(screen.queryByRole("form", { name: formName })).toBeNull();
  });
}

// a form's answer replaces its fields, so nothing in it can be changed while it saves; `save` is the first call it makes.
// `edit` makes one change, since Save waits for one
export function itHoldsItsFieldsWhileSaving(
  backend: () => FakeBackend,
  save: string,
  render: () => ReactNode,
  formName: string,
  edit: (form: HTMLElement) => unknown,
  button = "Save changes",
) {
  it("holds its fields still while it saves", async () => {
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    backend().on(save, async () => {
      await held;
      return problemReply("internal", 500);
    });
    renderInApp(render());
    const form = await screen.findByRole("form", { name: formName });
    const password = within(form).queryByLabelText("Your password");
    const submit = within(form).getByRole("button", { name: button });
    const fields = () =>
      [...form.querySelectorAll("input, textarea, button")].filter((el) => el !== password && el !== submit);
    const free = () => fields().filter((el) => !el.closest("[inert]"));
    await edit(form);
    if (password) typeInto(password, PASSWORD);
    expect(free().length).toBeGreaterThan(0);

    fireEvent.click(submit);
    await waitFor(() => expect(backend().callsTo(save)).toHaveLength(1));
    expect(free()).toEqual([]);
    expect(submit.closest("[inert]")).toBeNull();

    answer();
    await waitFor(() => expect(free()).toEqual(fields()));
  });
}
