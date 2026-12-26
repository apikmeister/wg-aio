// @vitest-environment jsdom
import { useState } from "react";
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

const CHERAS = "0193b6c0-0000-7000-8000-000000000901";
const KOTA_DAMANSARA = "0193b6c0-0000-7000-8000-000000000902";
const BRANCHES = [
  { id: CHERAS, code: "CHR", name: { en: "Cheras", ms: "Cheras", "zh-CN": "蕉赖" } },
  { id: KOTA_DAMANSARA, code: "KD", name: { en: "Kota Damansara", ms: "Kota Damansara", "zh-CN": "哥打白沙罗" } },
];

const ALL_ROLES = [
  { role: "owner", needsBranch: false },
  { role: "branch_manager", needsBranch: true },
  { role: "front_desk", needsBranch: true },
  { role: "detailer", needsBranch: true },
  { role: "sales", needsBranch: false },
];
const MANAGER_ROLES = [
  { role: "front_desk", needsBranch: true },
  { role: "detailer", needsBranch: true },
];
const EVERYTHING = { changeRole: true, changeBranch: true, resetPassword: true, deactivate: true };

const FARID = {
  id: "0193b6c0-0000-7000-8000-000000000301",
  displayName: "Farid (demo)",
  role: "front_desk",
  branchId: CHERAS,
  email: "farid@example.test",
  phone: "011-•••• 3001",
  status: "active",
  actions: EVERYTHING,
};
const AINA = {
  id: "0193b6c0-0000-7000-8000-000000000302",
  displayName: "Aina (demo)",
  role: "detailer",
  branchId: CHERAS,
  email: null,
  phone: "011-•••• 3002",
  status: "invited",
  actions: EVERYTHING,
};
const WEI = {
  id: "0193b6c0-0000-7000-8000-000000000304",
  displayName: "Wei (demo)",
  role: "sales",
  branchId: null,
  email: "wei@example.test",
  phone: null,
  status: "active",
  actions: { ...EVERYTHING, changeBranch: false },
};

const asOwner = (staff: object[] = [FARID, AINA]) => {
  backend.on("GET /api/admin/staff", { status: 200, body: { staff, assignableRoles: ALL_ROLES } });
  backend.on("GET /api/admin/branches", { status: 200, body: { branches: BRANCHES } });
};
const asManager = (staff: object[] = [FARID, AINA]) => {
  backend.on("GET /api/admin/staff", { status: 200, body: { staff, assignableRoles: MANAGER_ROLES } });
  backend.on("GET /api/admin/branches", { status: 200, body: { branches: [BRANCHES[0]] } });
};

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  asOwner();
});

describe("the Staff list", () => {
  it("lists the people the server says this actor manages, grouped by Branch", async () => {
    renderInApp(<StaffList />);

    const list = await screen.findByRole("list", { name: "Cheras · 2" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByRole("link", { name: "Farid (demo)" }).getAttribute("href")).toBe(
      `/staff/${FARID.id}`,
    );
    // the heading names the Branch, so each row gives only the role
    expect(within(rows[0]!).getByText("Front Desk")).toBeTruthy();
    expect(within(rows[0]!).getByText("farid@example.test")).toBeTruthy();
    expect(within(rows[1]!).getByText("Detailer")).toBeTruthy();
    expect(within(rows[1]!).getByText("Invited")).toBeTruthy();
    expect(within(rows[1]!).getByText("011-•••• 3002")).toBeTruthy();
    expect(screen.queryByText(CHERAS)).toBeNull();
  });

  it("names Branches in the reader's language, and none for roles without one", async () => {
    asOwner([FARID, WEI]);
    renderInApp(<StaffList />, "zh-CN");
    const cheras = await screen.findByRole("list", { name: "蕉赖 · 1" });
    expect(within(cheras).getByText("前台")).toBeTruthy();
    // a role with no Branch goes in its own group, last
    expect(within(screen.getByRole("list", { name: "所有分店 · 1" })).getByText("销售")).toBeTruthy();
  });

  it("finds someone by name, email or phone", async () => {
    asOwner([FARID, WEI]);
    renderInApp(<StaffList />);
    const search = await screen.findByRole("searchbox", { name: "Find someone by name, email or phone" });
    fireEvent.change(search, { target: { value: "wei" } });
    expect(screen.queryByRole("link", { name: "Farid (demo)" })).toBeNull();
    expect(screen.getByRole("link", { name: "Wei (demo)" })).toBeTruthy();
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByText("No one matches “zzz”.")).toBeTruthy();
  });

  it("shows a skeleton while loading", async () => {
    let release = () => {};
    backend.on(
      "GET /api/admin/staff",
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 200, body: { staff: [FARID], assignableRoles: ALL_ROLES } });
        }),
    );
    renderInApp(<StaffList />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/admin/staff")).toHaveLength(1));
    release();
    expect(await screen.findByRole("link", { name: "Farid (demo)" })).toBeTruthy();
  });

  it("says when there's nobody to manage, and offers an invite", async () => {
    asOwner([]);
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

    asOwner([FARID]);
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
  const sent = () => backend.callsTo("POST /api/admin/staff")[0]?.body;
  const invited = { status: 201, body: { id: "0193b6c0-0000-7000-8000-000000000303" } };

  it("sends the invite as typed, with the chosen Branch, and says where the link went", async () => {
    backend.on("POST /api/admin/staff", invited);
    renderInApp(<StaffInvite inboxHref="http://localhost:3000/demo/inbox" />);

    await screen.findByRole("textbox", { name: "Name" });
    fill("Name", "Hafiz (demo)");
    fill("Email", "hafiz@example.test");
    fill("Mobile number", "011-0000 3003");
    fireEvent.click(screen.getByRole("radio", { name: "Detailer" }));
    fireEvent.click(screen.getByRole("radio", { name: "Kota Damansara" }));
    fireEvent.click(screen.getByRole("radio", { name: "Bahasa Melayu" }));
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));

    expect(await screen.findByText("Invite sent to Hafiz (demo).")).toBeTruthy();
    expect(sent()).toEqual({
      role: "detailer",
      branchId: KOTA_DAMANSARA,
      displayName: "Hafiz (demo)",
      email: "hafiz@example.test",
      phone: "+601100003003",
      language: "ms",
    });
    expect(screen.getByRole("link", { name: "See it in the Dev Inbox" }).getAttribute("href")).toBe(
      "http://localhost:3000/demo/inbox",
    );
  });

  it("sends no Branch for the Owner and Sales, and doesn't ask for one", async () => {
    backend.on("POST /api/admin/staff", invited);
    renderInApp(<StaffInvite inboxHref={null} />);
    fireEvent.click(await screen.findByRole("radio", { name: "Sales" }));
    expect(screen.queryByRole("radiogroup", { name: "Branch" })).toBeNull();
    fill("Name", "Wei (demo)");
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    await screen.findByText("Invite sent to Wei (demo).");
    expect(sent()).toMatchObject({ role: "sales", branchId: null });
  });

  it("puts the floor roles first and the Owner last", async () => {
    renderInApp(<StaffInvite inboxHref={null} />);
    const roles = await screen.findByRole("radiogroup", { name: "Role" });
    expect(
      within(roles)
        .getAllByRole("radio")
        .map((r) => r.closest("label")?.textContent),
    ).toEqual(["Front Desk", "Detailer", "Branch Manager", "Sales", "Owner"]);
  });

  it("offers only the roles the server says, and picks the only Branch", async () => {
    asManager();
    backend.on("POST /api/admin/staff", invited);
    renderInApp(<StaffInvite inboxHref={null} />);
    const roles = await screen.findByRole("radiogroup", { name: "Role" });
    expect(
      within(roles)
        .getAllByRole("radio")
        .map((r) => r.closest("label")?.textContent),
    ).toEqual(["Front Desk", "Detailer"]);
    expect((screen.getByRole("radio", { name: "Cheras" }) as HTMLInputElement).checked).toBe(true);

    fill("Name", "Hafiz (demo)");
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    await screen.findByText("Invite sent to Hafiz (demo).");
    expect(sent()).toMatchObject({ role: "front_desk", branchId: CHERAS });
  });

  it("shows the refused state, not the form, when the server says no", async () => {
    backend.on("GET /api/admin/staff", problemReply("forbidden", 403));
    renderInApp(<StaffInvite inboxHref={null} />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send invite" })).toBeNull();
  });

  it("shows the refused state when there's no role this person may give", async () => {
    backend.on("GET /api/admin/staff", { status: 200, body: { staff: [], assignableRoles: [] } });
    renderInApp(<StaffInvite inboxHref={null} />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
  });

  it("starts a fresh form for the next invite", async () => {
    backend.on("POST /api/admin/staff", invited);
    renderInApp(<StaffInvite inboxHref={null} />);
    await screen.findByRole("textbox", { name: "Name" });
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
    renderInApp(<StaffInvite inboxHref={null} />);
    fireEvent.click(await screen.findByRole("button", { name: "Send invite" }));

    expect(await screen.findByText("Check the highlighted details.")).toBeTruthy();
    expect(screen.getByText("Enter a name of up to 80 characters.")).toBeTruthy();
    expect(screen.getByText("Enter a valid email, or a mobile number instead.")).toBeTruthy();
    expect(screen.getAllByText("This role needs a Branch, or the Branch isn't right for it.").length).toBeGreaterThan(
      0,
    );
    expect(screen.getByRole("textbox", { name: "Name" }).getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("textbox", { name: "Mobile number" }).getAttribute("aria-invalid")).toBeNull();
  });

  it.each([
    ["forbidden", 403, "You don't have access to this"],
    ["already-staff", 409, "That person is already Staff."],
    ["conflict", 409, "Someone changed this meanwhile, or the email and phone belong to different people."],
    ["unknown-branch", 400, "That Branch no longer exists. Pick another."],
    ["unauthorized", 401, "Please sign in again."],
    ["internal", 500, "Something went wrong on our side."],
  ])("says what %s means", async (slug, status, text) => {
    backend.on("POST /api/admin/staff", problemReply(slug, status));
    renderInApp(<StaffInvite inboxHref={null} />);
    await screen.findByRole("textbox", { name: "Name" });
    fill("Name", "Hafiz (demo)");
    fill("Email", "hafiz@example.test");
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    expect(await screen.findByText(new RegExp(`^${text.replace(/[.()]/g, "\\$&")}`))).toBeTruthy();
    // only our own failures come with one
    expect(screen.queryAllByText("Trace ID: trace-0000")).toHaveLength(slug === "internal" ? 1 : 0);
    expect(screen.getByRole("textbox", { name: "Name" })).toBeTruthy();
  });

  it("offers a retry when the server failed, and not when it refused", async () => {
    backend.on("POST /api/admin/staff", problemReply("internal", 500));
    renderInApp(<StaffInvite inboxHref={null} />);
    await screen.findByRole("textbox", { name: "Name" });
    fill("Name", "Hafiz (demo)");
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    const retry = await screen.findByRole("button", { name: "Try again" });
    backend.on("POST /api/admin/staff", invited);
    fireEvent.click(retry);
    expect(await screen.findByText("Invite sent to Hafiz (demo).")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/staff")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Invite someone else" }));
    backend.on("POST /api/admin/staff", problemReply("already-staff", 409));
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));
    await screen.findByText("That person is already Staff.");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("says it in the reader's language", async () => {
    backend.on("POST /api/admin/staff", problemReply("unknown-branch", 400));
    renderInApp(<StaffInvite inboxHref={null} />, "zh-CN");
    fireEvent.click(await screen.findByRole("button", { name: "发送邀请" }));
    expect(await screen.findByText("该分店已不存在，请另选一个。")).toBeTruthy();
  });

  it("leaves validity to the server, apart from the input types", async () => {
    backend.on("POST /api/admin/staff", problemReply("validation", 400, { errors: [] }));
    renderInApp(<StaffInvite inboxHref={null} />);
    await screen.findByRole("textbox", { name: "Name" });
    expect(screen.getByRole("textbox", { name: "Email" }).getAttribute("type")).toBe("email");
    expect(screen.getByRole("textbox", { name: "Mobile number" }).getAttribute("type")).toBe("tel");
    fill("Email", "not an email");
    fireEvent.click(screen.getByRole("button", { name: "Send invite" }));

    await waitFor(() => expect(backend.callsTo("POST /api/admin/staff")).toHaveLength(1));
    expect(sent()).toMatchObject({ displayName: "", email: "not an email" });
  });
});

describe("a Staff member's page", () => {
  const show = (member: object, assignableRoles = ALL_ROLES) =>
    backend.on("GET /api/admin/staff/{id}", { status: 200, body: { member, assignableRoles } });
  beforeEach(() => show(FARID));

  it("reads the one person from the server and shows what can be done to them", async () => {
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);

    expect(await screen.findByRole("heading", { name: "Farid (demo)" })).toBeTruthy();
    expect(backend.callsTo("GET /api/admin/staff/{id}")[0]?.path).toBe(`/api/admin/staff/${FARID.id}`);
    expect(backend.callsTo("GET /api/admin/staff")).toHaveLength(0);
    expect(screen.getByText("farid@example.test")).toBeTruthy();
    expect(screen.getByText("011-•••• 3001")).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Details" })).getByText("Cheras")).toBeTruthy();
    expect(screen.getByText("Front Desk · Cheras")).toBeTruthy();
    // role and Branch in one form, so the Branch isn't changed in two places
    const form = screen.getByRole("form", { name: /^Change role/ });
    expect(within(form).getByRole("button", { name: "Move to this Branch" })).toHaveProperty("disabled", true);
    expect(screen.getAllByRole("radiogroup", { name: "Branch" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Force a reset…" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Deactivate…" })).toBeTruthy();
  });

  it("shows only the actions the server allows", async () => {
    show({ ...FARID, actions: { changeRole: false, changeBranch: false, resetPassword: true, deactivate: false } });
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    await screen.findByRole("heading", { name: "Farid (demo)" });
    expect(screen.queryByRole("form", { name: /Change role/ })).toBeNull();
    expect(screen.queryByRole("form", { name: "Change Branch" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Deactivate…" })).toBeNull();
    expect(screen.getByRole("button", { name: "Force a reset…" })).toBeTruthy();
  });

  it("says when the server doesn't know them, or they're outside your Staff", async () => {
    backend.on("GET /api/admin/staff/{id}", problemReply("not-found", 404));
    renderInApp(<StaffDetail id="0193b6c0-0000-7000-8000-000000000399" inboxHref={null} />);
    expect(await screen.findByText("Not on your Staff list")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to Staff" }).getAttribute("href")).toBe("/staff");
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("shows a skeleton, then the problem with a retry", async () => {
    let release = () => {};
    backend.on(
      "GET /api/admin/staff/{id}",
      () =>
        new Promise((resolve) => {
          release = () => resolve(problemReply("internal", 500));
        }),
    );
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/admin/staff/{id}")).toHaveLength(1));
    release();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();

    show(FARID);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Farid (demo)" })).toBeTruthy();
  });

  it("shows the refused state when the server says no", async () => {
    backend.on("GET /api/admin/staff/{id}", problemReply("forbidden", 403));
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    expect(await screen.findByText("You don't have access to this")).toBeTruthy();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("starts over when the page moves to someone else", async () => {
    backend.on("POST /api/admin/staff/{id}/deactivate", { status: 204 });
    function Paging() {
      const [id, setId] = useState(FARID.id);
      return (
        <>
          <a href="#next" onClick={() => setId(AINA.id)}>
            Next person
          </a>
          <StaffDetail id={id} inboxHref={null} />
        </>
      );
    }
    renderInApp(<Paging />);
    fireEvent.click(await screen.findByRole("button", { name: "Deactivate…" }));
    fireEvent.click(screen.getByRole("button", { name: "Deactivate Farid (demo)" }));
    await screen.findByText("Farid (demo) no longer has WG Admin access.");

    show(AINA);
    fireEvent.click(screen.getByRole("link", { name: "Next person" }));
    expect(await screen.findByRole("heading", { name: "Aina (demo)" })).toBeTruthy();
    expect(screen.queryByText("Farid (demo) no longer has WG Admin access.")).toBeNull();
  });

  const PASSWORD = "demo-password-demo-password";
  const changeRoleTo = async (role: string, branch?: string) => {
    await screen.findByRole("heading", { name: /\(demo\)/ });
    const form = screen.getByRole("form", { name: /^Change role/ });
    fireEvent.click(within(form).getByRole("radio", { name: role }));
    if (branch) fireEvent.click(within(form).getByRole("radio", { name: branch }));
    fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: PASSWORD } });
    fireEvent.click(within(form).getByRole("button", { name: "Change role" }));
  };
  const rolePut = () => backend.callsTo("PUT /api/admin/staff/{id}/role")[0];

  it("changes the role after the password is re-entered, keeping the Branch", async () => {
    backend.on("POST /api/admin/auth/reauth", { status: 204 });
    backend.on("PUT /api/admin/staff/{id}/role", { status: 204 });
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    await changeRoleTo("Detailer");

    expect(await screen.findByText("Role changed to Detailer. They've been signed out.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/auth/reauth")[0]?.body).toEqual({ password: PASSWORD });
    expect(rolePut()?.path).toBe(`/api/admin/staff/${FARID.id}/role`);
    expect(rolePut()?.body).toEqual({ role: "detailer", branchId: CHERAS });
    await waitFor(() => expect(backend.callsTo("GET /api/admin/staff/{id}").length).toBeGreaterThan(1));
  });

  it("sends no Branch when the new role has none", async () => {
    backend.on("POST /api/admin/auth/reauth", { status: 204 });
    backend.on("PUT /api/admin/staff/{id}/role", { status: 204 });
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    await changeRoleTo("Sales");
    await screen.findByText("Role changed to Sales. They've been signed out.");
    expect(rolePut()?.body).toEqual({ role: "sales", branchId: null });
  });

  it("asks for a Branch when the new role needs one", async () => {
    show(WEI);
    backend.on("POST /api/admin/auth/reauth", { status: 204 });
    backend.on("PUT /api/admin/staff/{id}/role", { status: 204 });
    renderInApp(<StaffDetail id={WEI.id} inboxHref={null} />);
    await screen.findByRole("heading", { name: "Wei (demo)" });
    const form = screen.getByRole("form", { name: /^Change role/ });
    expect(within(form).queryByRole("radiogroup", { name: "Branch" })).toBeNull();
    await changeRoleTo("Branch Manager", "Kota Damansara");
    await screen.findByText("Role changed to Branch Manager. They've been signed out.");
    expect(rolePut()?.body).toEqual({ role: "branch_manager", branchId: KOTA_DAMANSARA });
  });

  it("offers only the roles the server says", async () => {
    asManager();
    show(FARID, MANAGER_ROLES);
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    await screen.findByRole("heading", { name: "Farid (demo)" });
    const roles = within(screen.getByRole("form", { name: /^Change role/ })).getByRole("radiogroup", {
      name: "New role",
    });
    expect(within(roles).getAllByRole("radio")).toHaveLength(2);
    expect(screen.queryByRole("radio", { name: "Owner" })).toBeNull();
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
    expect(screen.queryByText("Trace ID: trace-0000")).toBeNull();
  });

  it("moves the person to another Branch without asking for a password", async () => {
    backend.on("PUT /api/admin/staff/{id}/branch", { status: 204 });
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    await screen.findByRole("heading", { name: "Farid (demo)" });
    const section = screen.getByRole("form", { name: "Change role or Branch" });
    expect(within(section).getByRole("radio", { name: "Cheras" })).toHaveProperty("checked", true);
    fireEvent.click(within(section).getByRole("radio", { name: "Kota Damansara" }));
    expect(within(section).queryByLabelText("Your password")).toBeNull();
    fireEvent.click(within(section).getByRole("button", { name: "Move to this Branch" }));

    expect(await screen.findByText("Moved to Kota Damansara.")).toBeTruthy();
    const put = backend.callsTo("PUT /api/admin/staff/{id}/branch")[0];
    expect(put?.path).toBe(`/api/admin/staff/${FARID.id}/branch`);
    expect(put?.body).toEqual({ branchId: KOTA_DAMANSARA });
    expect(backend.callsTo("POST /api/admin/auth/reauth")).toHaveLength(0);
  });

  it("moves Branch on its own form when only that is allowed", async () => {
    show({ ...FARID, actions: { ...FARID.actions, changeRole: false } });
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    await screen.findByRole("heading", { name: "Farid (demo)" });
    expect(screen.queryByRole("form", { name: /Change role/ })).toBeNull();
    expect(screen.getByRole("form", { name: "Change Branch" })).toBeTruthy();
  });

  it("names an unknown Branch when moving fails", async () => {
    backend.on("PUT /api/admin/staff/{id}/branch", problemReply("unknown-branch", 400));
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />, "ms");
    await screen.findByRole("heading", { name: "Farid (demo)" });
    const section = screen.getByRole("form", { name: "Tukar peranan atau Cawangan" });
    fireEvent.click(within(section).getByRole("radio", { name: "Kota Damansara" }));
    fireEvent.click(within(section).getByRole("button", { name: "Pindah ke Cawangan ini" }));
    expect(await screen.findByText("Cawangan itu tiada lagi. Pilih yang lain.")).toBeTruthy();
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

  it("retries a reset that failed on the server's side", async () => {
    backend.on("POST /api/admin/staff/{id}/password-reset", problemReply("internal", 500));
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    fireEvent.click(await screen.findByRole("button", { name: "Force a reset…" }));
    fireEvent.click(screen.getByRole("button", { name: "Send the reset link" }));
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText("Trace ID: trace-0000")).toBeTruthy();

    backend.on("POST /api/admin/staff/{id}/password-reset", { status: 204 });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Reset link sent. Their old password no longer works.")).toBeTruthy();
  });

  it("deactivates once confirmed, and remembers who it was", async () => {
    backend.on("POST /api/admin/staff/{id}/deactivate", () => {
      backend.on("GET /api/admin/staff/{id}", problemReply("not-found", 404));
      return { status: 204 };
    });
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    fireEvent.click(await screen.findByRole("button", { name: "Deactivate…" }));
    fireEvent.click(screen.getByRole("button", { name: "Deactivate Farid (demo)" }));

    expect(await screen.findByText("Farid (demo) no longer has WG Admin access.")).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/staff/{id}/deactivate")[0]?.path).toBe(
      `/api/admin/staff/${FARID.id}/deactivate`,
    );
    await waitFor(() => expect(backend.callsTo("GET /api/admin/staff/{id}").length).toBeGreaterThan(1));
    expect(screen.getByText("Farid (demo) no longer has WG Admin access.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to Staff" })).toBeTruthy();
  });

  it.each([
    ["forbidden", 403, "You don't have access to this"],
    ["conflict", 409, /^Someone changed this meanwhile/],
    ["not-found", 404, "This person isn't on your Staff list any more."],
  ])("says when the server refuses with %s", async (slug, status, text) => {
    backend.on("POST /api/admin/staff/{id}/deactivate", problemReply(slug, status));
    renderInApp(<StaffDetail id={FARID.id} inboxHref={null} />);
    fireEvent.click(await screen.findByRole("button", { name: "Deactivate…" }));
    fireEvent.click(screen.getByRole("button", { name: "Deactivate Farid (demo)" }));
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByText("Trace ID: trace-0000")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});
