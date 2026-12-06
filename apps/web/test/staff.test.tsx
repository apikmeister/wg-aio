// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { StaffDetail } from "@/components/staff/staff-detail";
import { StaffInvite } from "@/components/staff/staff-invite";
import { StaffList } from "@/components/staff/staff-list";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/staff" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});
beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
});

const CHERAS = "0193b6c0-0000-7000-8000-000000000901";
const FARID = {
  id: "0193b6c0-0000-7000-8000-000000000301",
  displayName: "Farid (demo)",
  role: "front_desk",
  branchId: CHERAS,
  email: "farid@example.test",
  phone: "+60 11-•••• 3001",
  status: "active",
} as const;
const AINA = {
  id: "0193b6c0-0000-7000-8000-000000000302",
  displayName: "Aina (demo)",
  role: "detailer",
  branchId: CHERAS,
  email: null,
  phone: "+60 11-•••• 3002",
  status: "invited",
} as const;

describe("the Staff list", () => {
  it("lists the people the server says this actor manages", async () => {
    backend.on("GET /api/admin/staff", { status: 200, body: { staff: [FARID, AINA] } });
    renderInApp(<StaffList />);

    const list = await screen.findByRole("list", { name: "Staff" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByRole("link", { name: "Farid (demo)" }).getAttribute("href")).toBe(
      `/staff/${FARID.id}`,
    );
    expect(within(rows[0]!).getByText("Front Desk")).toBeTruthy();
    expect(within(rows[0]!).getByText("farid@example.test")).toBeTruthy();
    expect(within(rows[1]!).getByText("Detailer")).toBeTruthy();
    expect(within(rows[1]!).getByText("Invited")).toBeTruthy();
    expect(within(rows[1]!).getByText("+60 11-•••• 3002")).toBeTruthy();
  });

  it("shows a skeleton while loading", async () => {
    let release = () => {};
    backend.on(
      "GET /api/admin/staff",
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 200, body: { staff: [FARID] } });
        }),
    );
    renderInApp(<StaffList />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/admin/staff")).toHaveLength(1));
    release();
    expect(await screen.findByRole("link", { name: "Farid (demo)" })).toBeTruthy();
  });

  it("says when there's nobody to manage, and offers an invite", async () => {
    backend.on("GET /api/admin/staff", { status: 200, body: { staff: [] } });
    renderInApp(<StaffList />);
    expect(await screen.findByText("No Staff to manage yet")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Invite Staff" }).getAttribute("href")).toBe("/staff/invite");
  });

  it("shows the problem, its trace id and a retry", async () => {
    backend.on("GET /api/admin/staff", problemReply("internal", 500));
    renderInApp(<StaffList />);
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Invite Staff" })).toBeNull();

    backend.on("GET /api/admin/staff", { status: 200, body: { staff: [FARID] } });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Farid (demo)" })).toBeTruthy();
  });

  it("shows the refused state and no actions when the server says no", async () => {
    backend.on("GET /api/admin/staff", problemReply("forbidden", 403));
    renderInApp(<StaffList />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Invite Staff" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});

describe("the invite form", () => {
  const fill = (label: string, value: string) =>
    fireEvent.change(screen.getByRole("textbox", { name: label }), { target: { value } });

  it("sends the invite as typed and says where the link went", async () => {
    backend.on("POST /api/admin/staff", { status: 201, body: { id: "0193b6c0-0000-7000-8000-000000000303" } });
    renderInApp(<StaffInvite ownBranchId={CHERAS} inboxHref="http://localhost:3000/demo/inbox" />);

    fill("Name", "Hafiz (demo)");
    fill("Email", "hafiz@example.test");
    fill("Mobile number", "011-0000 3003");
    fireEvent.click(screen.getByRole("radio", { name: "Detailer" }));
    fireEvent.click(screen.getByRole("radio", { name: "Bahasa Melayu" }));
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));

    expect(await screen.findByText("Invite sent to Hafiz (demo).")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/staff")[0]?.body).toEqual({
      role: "detailer",
      branchId: CHERAS,
      displayName: "Hafiz (demo)",
      email: "hafiz@example.test",
      phone: "+601100003003",
      language: "ms",
    });
    expect(screen.getByRole("link", { name: "See it in the Dev Inbox" }).getAttribute("href")).toBe(
      "http://localhost:3000/demo/inbox",
    );
  });

  it("starts a fresh form for the next invite", async () => {
    backend.on("POST /api/admin/staff", { status: 201, body: { id: "0193b6c0-0000-7000-8000-000000000303" } });
    renderInApp(<StaffInvite ownBranchId={CHERAS} inboxHref={null} />);
    fill("Name", "Hafiz (demo)");
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    await screen.findByText("Invite sent to Hafiz (demo).");
    expect(screen.queryByRole("link", { name: "See it in the Dev Inbox" })).toBeNull();
    expect(screen.getByRole("link", { name: "Back to Staff" }).getAttribute("href")).toBe("/staff");

    fireEvent.click(screen.getByRole("button", { name: "Invite someone else" }));
    expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("");
  });

  it("shows the server's field errors beside each field", async () => {
    backend.on(
      "POST /api/admin/staff",
      problemReply("validation", 400, {
        errors: [
          { path: "displayName", message: "Too small" },
          { path: "email", message: "An email or a phone is needed" },
          { path: "branchId", message: "Branch roles need a Branch, the Owner and Sales have none" },
        ],
      }),
    );
    renderInApp(<StaffInvite ownBranchId={null} inboxHref={null} />);
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));

    expect(await screen.findByText("Check the highlighted details.")).toBeTruthy();
    expect(screen.getByText("Enter a name of up to 80 characters.")).toBeTruthy();
    expect(screen.getByText("Enter a valid email, or a mobile number instead.")).toBeTruthy();
    expect(screen.getByText("This role needs a Branch, or the Branch isn't right for it.")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Name" }).getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("textbox", { name: "Mobile number" }).getAttribute("aria-invalid")).toBeNull();
  });

  it.each([
    ["forbidden", 403, "You can't do that for this person or role."],
    ["already-staff", 409, "That person is already Staff."],
    ["conflict", 409, "Someone changed this meanwhile, or the email and phone belong to different people."],
    ["unauthorized", 401, "Please sign in again."],
    ["internal", 500, "Something went wrong on our side."],
  ])("says what %s means", async (slug, status, text) => {
    backend.on("POST /api/admin/staff", problemReply(slug, status));
    renderInApp(<StaffInvite ownBranchId={CHERAS} inboxHref={null} />);
    fill("Name", "Hafiz (demo)");
    fill("Email", "hafiz@example.test");
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    expect(await screen.findByText(new RegExp(`^${text.replace(/[.()]/g, "\\$&")}`))).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Name" })).toBeTruthy();
  });

  it("says it in the reader's language", async () => {
    backend.on("POST /api/admin/staff", problemReply("already-staff", 409));
    renderInApp(<StaffInvite ownBranchId={CHERAS} inboxHref={null} />, "zh-CN");
    fireEvent.click(screen.getByRole("button", { name: "发送邀请" }));
    expect(await screen.findByText("此人已经是员工。")).toBeTruthy();
  });

  it("leaves validity to the server, apart from the input types", async () => {
    backend.on("POST /api/admin/staff", problemReply("validation", 400, { errors: [] }));
    renderInApp(<StaffInvite ownBranchId={null} inboxHref={null} />);
    expect(screen.getByRole("textbox", { name: "Email" }).getAttribute("type")).toBe("email");
    expect(screen.getByRole("textbox", { name: "Mobile number" }).getAttribute("type")).toBe("tel");
    fill("Email", "not an email");
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));

    await waitFor(() => expect(backend.callsTo("POST /api/admin/staff")).toHaveLength(1));
    expect(backend.callsTo("POST /api/admin/staff")[0]?.body).toMatchObject({ displayName: "", email: "not an email" });
  });
});

describe("a Staff member's page", () => {
  beforeEach(() => {
    backend.on("GET /api/admin/staff", { status: 200, body: { staff: [FARID, AINA] } });
  });

  it("shows the person and what can be done to them", async () => {
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);

    expect(await screen.findByRole("heading", { name: "Farid (demo)" })).toBeTruthy();
    expect(screen.getByText("farid@example.test")).toBeTruthy();
    expect(screen.getByText("+60 11-•••• 3001")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change role" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Force a reset…" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Deactivate…" })).toBeTruthy();
  });

  it("offers nothing for someone the server didn't list", async () => {
    renderInApp(<StaffDetail id="0193b6c0-0000-7000-8000-000000000399" inboxHref={null} />);
    expect(await screen.findByText("Not on your Staff list")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to Staff" }).getAttribute("href")).toBe("/staff");
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("shows a skeleton, then the problem with a retry", async () => {
    let release = () => {};
    backend.on(
      "GET /api/admin/staff",
      () =>
        new Promise((resolve) => {
          release = () => resolve(problemReply("internal", 500));
        }),
    );
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/admin/staff")).toHaveLength(1));
    release();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();

    backend.on("GET /api/admin/staff", { status: 200, body: { staff: [FARID] } });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Farid (demo)" })).toBeTruthy();
  });

  it("shows the refused state when the server says no", async () => {
    backend.on("GET /api/admin/staff", problemReply("forbidden", 403));
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  const PASSWORD = "demo-password-demo-password";
  const changeRoleTo = async (role: string) => {
    await screen.findByRole("heading", { name: "Farid (demo)" });
    fireEvent.click(screen.getByRole("radio", { name: role }));
    fireEvent.change(screen.getByLabelText("Your password"), { target: { value: PASSWORD } });
    fireEvent.click(screen.getByRole("button", { name: "Change role" }));
  };

  it("changes the role after the password is re-entered", async () => {
    backend.on("POST /api/admin/auth/reauth", { status: 204 });
    backend.on("PUT /api/admin/staff/{id}/role", { status: 204 });
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    await changeRoleTo("Detailer");

    expect(await screen.findByText("Role changed to Detailer. They've been signed out.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/auth/reauth")[0]?.body).toEqual({ password: PASSWORD });
    const put = backend.callsTo("PUT /api/admin/staff/{id}/role")[0];
    expect(put?.path).toBe(`/api/admin/staff/${FARID.id}/role`);
    expect(put?.body).toEqual({ role: "detailer", branchId: CHERAS });
    await waitFor(() => expect(backend.callsTo("GET /api/admin/staff").length).toBeGreaterThan(1));
  });

  it("stops at a wrong password", async () => {
    backend.on("POST /api/admin/auth/reauth", problemReply("sign-in-failed", 401));
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    await changeRoleTo("Detailer");

    expect(await screen.findByText("That password isn't right.")).toBeTruthy();
    expect(backend.callsTo("PUT /api/admin/staff/{id}/role")).toHaveLength(0);
  });

  it("shows what the server refused about the new role", async () => {
    backend.on("POST /api/admin/auth/reauth", { status: 204 });
    backend.on(
      "PUT /api/admin/staff/{id}/role",
      problemReply("validation", 400, { errors: [{ path: "branchId", message: "Branch roles need a Branch" }] }),
    );
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    await changeRoleTo("Sales");

    expect(await screen.findByText("This role needs a Branch, or the Branch isn't right for it.")).toBeTruthy();
    expect(screen.getByText("Check the highlighted details.")).toBeTruthy();
  });

  it("forces a password reset once confirmed", async () => {
    backend.on("POST /api/admin/staff/{id}/password-reset", { status: 204 });
    renderInApp(<StaffDetail id={FARID.id} inboxHref="http://localhost:3000/demo/inbox" />);
    fireEvent.click(await screen.findByRole("button", { name: "Force a reset…" }));
    expect(backend.callsTo("POST /api/admin/staff/{id}/password-reset")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Send the reset link" }));
    expect(await screen.findByText("Reset link sent. Their old password no longer works.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/staff/{id}/password-reset")[0]?.path).toBe(
      `/api/admin/staff/${FARID.id}/password-reset`,
    );
    expect(screen.getByRole("link", { name: "See it in the Dev Inbox" })).toBeTruthy();
  });

  it("can back out of a reset", async () => {
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    fireEvent.click(await screen.findByRole("button", { name: "Force a reset…" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Send the reset link" })).toBeNull();
    expect(backend.callsTo("POST /api/admin/staff/{id}/password-reset")).toHaveLength(0);
  });

  it("deactivates once confirmed, and the person drops off the list", async () => {
    backend.on("POST /api/admin/staff/{id}/deactivate", () => {
      backend.on("GET /api/admin/staff", { status: 200, body: { staff: [AINA] } });
      return { status: 204 };
    });
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    fireEvent.click(await screen.findByRole("button", { name: "Deactivate…" }));
    fireEvent.click(screen.getByRole("button", { name: "Deactivate Farid (demo)" }));

    expect(await screen.findByText("Farid (demo) no longer has WG Admin access.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/staff/{id}/deactivate")[0]?.path).toBe(
      `/api/admin/staff/${FARID.id}/deactivate`,
    );
    await waitFor(() => expect(backend.callsTo("GET /api/admin/staff").length).toBeGreaterThan(1));
    expect(screen.getByText("Farid (demo) no longer has WG Admin access.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to Staff" })).toBeTruthy();
  });

  it.each([
    ["forbidden", 403, "You can't do that for this person or role."],
    ["conflict", 409, /^Someone changed this meanwhile/],
    ["not-found", 404, "This person isn't on your Staff list any more."],
  ])("says when the server refuses with %s", async (slug, status, text) => {
    backend.on("POST /api/admin/staff/{id}/deactivate", problemReply(slug, status));
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    fireEvent.click(await screen.findByRole("button", { name: "Deactivate…" }));
    fireEvent.click(screen.getByRole("button", { name: "Deactivate Farid (demo)" }));
    expect(await screen.findByText(text)).toBeTruthy();
  });
});
