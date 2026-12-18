// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ProfileScreen } from "@/components/profile/profile-screen";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/profile" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

const id = (n: number) => `0193b6c0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const CHERAS = id(901);
const HERE = id(5001);
const LAPTOP = id(5002);
const OLD_TABLET = id(5003);
const PHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1";
const LAPTOP_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0";

type Role = "owner" | "branch_manager" | "front_desk" | "detailer" | "sales";
const HOLDS_PIN: Role[] = ["owner", "branch_manager"];

const me = (role: Role, over: Record<string, unknown> = {}) => ({
  id: id(102),
  site: "admin",
  customerId: null,
  staff: { role, branchId: role === "owner" || role === "sales" ? null : CHERAS, displayName: "Siew Ling" },
  uiLanguage: "en",
  theme: "dark",
  ...over,
});

const SESSIONS = [
  {
    id: HERE,
    device: PHONE_UA,
    createdAt: "2026-12-07T09:00:00+08:00",
    lastSeenAt: "2026-12-07T09:30:00+08:00",
    current: true,
  },
  {
    id: LAPTOP,
    device: LAPTOP_UA,
    createdAt: "2026-12-06T08:00:00+08:00",
    lastSeenAt: "2026-12-06T17:45:00+08:00",
    current: false,
  },
  {
    id: OLD_TABLET,
    device: null,
    createdAt: "2026-12-05T08:00:00+08:00",
    lastSeenAt: "2026-12-05T08:10:00+08:00",
    current: false,
  },
];

const profileBody = (role: Role, over: Record<string, unknown> = {}) => ({
  me: me(role),
  managerPin: HOLDS_PIN.includes(role) ? { set: false } : null,
  sessions: SESSIONS,
  ...over,
});

const asRole = (role: Role, over: Record<string, unknown> = {}) =>
  backend.on("GET /api/admin/profile", { status: 200, body: profileBody(role, over) });

const region = (name: string) => screen.getByRole("region", { name });
const sessionsList = () => screen.findByRole("list", { name: "Active sessions" });

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  asRole("branch_manager");
});

describe("the Staff Profile", () => {
  it("shows the Login and its active Admin sessions, this one marked", async () => {
    renderInApp(<ProfileScreen />);

    const list = await sessionsList();
    expect(screen.getByText("Siew Ling")).toBeTruthy();
    expect(screen.getByText("Branch Manager")).toBeTruthy();
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText("This session")).toBeTruthy();
    expect(within(rows[0]!).getByText("Safari on iPhone")).toBeTruthy();
    expect(within(rows[1]!).queryByText("This session")).toBeNull();
    expect(within(rows[1]!).getByText(/Last active .*6 Dec 2026.*17:45/)).toBeTruthy();
    expect(within(rows[2]!).getByText("Unknown device")).toBeTruthy();
  });

  it("ends another session and lists what's left", async () => {
    backend.on("POST /api/admin/profile/sessions/{id}/revoke", { status: 204 });
    renderInApp(<ProfileScreen />);
    const rows = within(await sessionsList()).getAllByRole("listitem");

    asRole("branch_manager", { sessions: SESSIONS.filter((s) => s.id !== LAPTOP) });
    fireEvent.click(within(rows[1]!).getByRole("button", { name: "End session" }));

    await waitFor(async () => expect(within(await sessionsList()).getAllByRole("listitem")).toHaveLength(2));
    const [call] = backend.callsTo("POST /api/admin/profile/sessions/{id}/revoke");
    expect(call?.path).toBe(`/api/admin/profile/sessions/${LAPTOP}/revoke`);
    expect(call?.headers["x-requested-with"]).toBe("wg-web");
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("signs out when this session is the one ended", async () => {
    backend.on("POST /api/admin/profile/sessions/{id}/revoke", { status: 204 });
    renderInApp(<ProfileScreen />);
    const rows = within(await sessionsList()).getAllByRole("listitem");

    fireEvent.click(within(rows[0]!).getByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/sign-in"));
    expect(backend.callsTo("POST /api/admin/profile/sessions/{id}/revoke")[0]?.path).toContain(HERE);
  });

  it("signs out everywhere", async () => {
    backend.on("POST /api/admin/auth/sign-out-everywhere", { status: 204 });
    renderInApp(<ProfileScreen />);
    await sessionsList();

    fireEvent.click(screen.getByRole("button", { name: "Sign out everywhere" }));

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/sign-in"));
    expect(backend.callsTo("POST /api/admin/auth/sign-out-everywhere")).toHaveLength(1);
  });

  it("shows why a session couldn't be ended", async () => {
    backend.on("POST /api/admin/profile/sessions/{id}/revoke", problemReply("not-found", 404));
    renderInApp(<ProfileScreen />);
    const rows = within(await sessionsList()).getAllByRole("listitem");
    fireEvent.click(within(rows[1]!).getByRole("button", { name: "End session" }));
    expect(await screen.findByText("That session has already ended.")).toBeTruthy();
  });

  it("shows a skeleton while loading", async () => {
    let release = () => {};
    backend.on(
      "GET /api/admin/profile",
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 200, body: profileBody("front_desk") });
        }),
    );
    renderInApp(<ProfileScreen />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/admin/profile")).toHaveLength(1));
    release();
    expect(await sessionsList()).toBeTruthy();
  });

  it("shows the problem, its trace id and a retry", async () => {
    backend.on("GET /api/admin/profile", problemReply("internal", 500));
    renderInApp(<ProfileScreen />);
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();

    asRole("front_desk");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await sessionsList()).toBeTruthy();
  });

  it("speaks the reader's language", async () => {
    renderInApp(<ProfileScreen />, "zh-CN");
    expect(await screen.findByRole("list", { name: "活跃会话" })).toBeTruthy();
  });
});

describe("changing the password", () => {
  const change = (current: string, next: string) => {
    const form = region("Password");
    fireEvent.change(within(form).getByLabelText("Current password"), { target: { value: current } });
    fireEvent.change(within(form).getByLabelText("New password"), { target: { value: next } });
    fireEvent.click(within(form).getByRole("button", { name: "Change password" }));
  };

  it("sends the current and new password, and says the other sessions were signed out", async () => {
    backend.on("PUT /api/admin/profile/password", { status: 204 });
    renderInApp(<ProfileScreen />);
    await sessionsList();

    asRole("branch_manager", { sessions: [SESSIONS[0]] });
    change("abcabcabcabc", "xyzxyzxyzxyz");

    expect(await screen.findByText("Password changed. Your other sessions were signed out.")).toBeTruthy();
    expect(backend.callsTo("PUT /api/admin/profile/password")[0]?.body).toEqual({
      currentPassword: "abcabcabcabc",
      newPassword: "xyzxyzxyzxyz",
    });
    await waitFor(async () => expect(within(await sessionsList()).getAllByRole("listitem")).toHaveLength(1));
    expect((within(region("Password")).getByLabelText("Current password") as HTMLInputElement).value).toBe("");
  });

  it("says when the current password is wrong", async () => {
    backend.on("PUT /api/admin/profile/password", problemReply("wrong-password", 403));
    renderInApp(<ProfileScreen />);
    await sessionsList();
    change("abcabcabcabc", "xyzxyzxyzxyz");
    expect(await screen.findByText("That isn't your current password.")).toBeTruthy();
  });

  it("names the password rule the server found broken", async () => {
    backend.on(
      "PUT /api/admin/profile/password",
      problemReply("weak-password", 400, { errors: [{ path: "newPassword", message: "too-short" }] }),
    );
    renderInApp(<ProfileScreen />);
    await sessionsList();
    change("abcabcabcabc", "xyz");
    expect(await screen.findByText("That's too short.")).toBeTruthy();
  });

  it("says how long to wait once locked", async () => {
    backend.on("PUT /api/admin/profile/password", problemReply("locked", 429, { retryAfterSeconds: 900 }));
    renderInApp(<ProfileScreen />);
    await sessionsList();
    change("abcabcabcabc", "xyzxyzxyzxyz");
    expect(await screen.findByText("Too many tries. Try again in 15 minutes.")).toBeTruthy();
  });
});

describe("theme and interface language", () => {
  const cookieWrites = () => {
    const spy = vi.spyOn(Document.prototype, "cookie", "set");
    return () => spy.mock.calls.map(([c]) => String(c).split(";")[0]);
  };

  afterEach(() => {
    vi.restoreAllMocks();
    document.documentElement.className = "";
  });

  it("marks the Login's saved theme and language", async () => {
    asRole("branch_manager", { me: me("branch_manager", { uiLanguage: "ms", theme: "light" }) });
    renderInApp(<ProfileScreen />, "ms");
    await screen.findByRole("list", { name: "Sesi aktif" });
    const prefs = region("Tema dan bahasa");
    expect((within(prefs).getByRole("radio", { name: "Mod cerah" }) as HTMLInputElement).checked).toBe(true);
    expect((within(prefs).getByRole("radio", { name: "Bahasa Melayu" }) as HTMLInputElement).checked).toBe(true);
    // the screen matches the Login, so there's nothing extra to save
    expect(within(prefs).queryByRole("button")).toBeNull();
  });

  it("saves the theme on screen when the sidebar switch changed it in this browser only", async () => {
    // the Login says dark; the page was painted light
    backend.on("PUT /api/admin/profile/preferences", { status: 200, body: me("branch_manager", { theme: "light" }) });
    const writes = cookieWrites();
    renderInApp(<ProfileScreen />);
    await sessionsList();
    const prefs = region("Theme and language");
    expect((within(prefs).getByRole("radio", { name: "Dark mode" }) as HTMLInputElement).checked).toBe(true);

    fireEvent.click(within(prefs).getByRole("button", { name: "Save Light mode to your Login" }));

    await waitFor(() =>
      expect((within(prefs).getByRole("radio", { name: "Light mode" }) as HTMLInputElement).checked).toBe(true),
    );
    expect(backend.callsTo("PUT /api/admin/profile/preferences").map((c) => c.body)).toEqual([{ theme: "light" }]);
    expect(writes()).toContain("__Host-wg_theme=light");
    expect(within(prefs).queryByRole("button")).toBeNull();
  });

  it("saves the theme to the Login, then paints it and sets the cookie", async () => {
    asRole("branch_manager", { me: me("branch_manager", { theme: "light" }) });
    backend.on("PUT /api/admin/profile/preferences", { status: 200, body: me("branch_manager", { theme: "dark" }) });
    const writes = cookieWrites();
    renderInApp(<ProfileScreen />);
    await sessionsList();

    fireEvent.click(within(region("Theme and language")).getByRole("radio", { name: "Dark mode" }));

    await waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(true));
    expect(backend.callsTo("PUT /api/admin/profile/preferences").map((c) => c.body)).toEqual([{ theme: "dark" }]);
    expect(writes()).toContain("__Host-wg_theme=dark");
    expect(
      (within(region("Theme and language")).getByRole("radio", { name: "Dark mode" }) as HTMLInputElement).checked,
    ).toBe(true);
  });

  it("saves the language to the Login, then sets the cookie and repaints in it", async () => {
    backend.on("PUT /api/admin/profile/preferences", {
      status: 200,
      body: me("branch_manager", { uiLanguage: "ms" }),
    });
    const writes = cookieWrites();
    renderInApp(<ProfileScreen />);
    await sessionsList();

    fireEvent.click(within(region("Theme and language")).getByRole("radio", { name: "Bahasa Melayu" }));

    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(backend.callsTo("PUT /api/admin/profile/preferences").map((c) => c.body)).toEqual([{ uiLanguage: "ms" }]);
    expect(writes()).toContain("__Host-wg_lang=ms");
  });

  it("leaves the cookies alone and says so when the save fails", async () => {
    backend.on("PUT /api/admin/profile/preferences", problemReply("internal", 500));
    const writes = cookieWrites();
    renderInApp(<ProfileScreen />);
    await sessionsList();

    fireEvent.click(within(region("Theme and language")).getByRole("radio", { name: "中文" }));

    expect(await screen.findByText("That setting didn't save. Try again.")).toBeTruthy();
    expect(writes()).toEqual([]);
    expect(router.refresh).not.toHaveBeenCalled();
  });
});

describe("the Manager PIN", () => {
  for (const role of ["owner", "branch_manager", "front_desk", "detailer", "sales"] as const) {
    const holds = HOLDS_PIN.includes(role);
    it(`is ${holds ? "offered" : "not offered"} to ${role}`, async () => {
      asRole(role);
      renderInApp(<ProfileScreen />);
      await sessionsList();
      expect(screen.queryByRole("region", { name: "Manager PIN" }) !== null).toBe(holds);
    });
  }

  const setPin = (password: string, pin: string) => {
    const form = region("Manager PIN");
    fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: password } });
    fireEvent.change(within(form).getByLabelText("New PIN"), { target: { value: pin } });
    fireEvent.click(within(form).getByRole("button", { name: "Set PIN" }));
  };

  it("asks for the password first, then saves the PIN", async () => {
    backend.on("POST /api/admin/auth/reauth", { status: 204 });
    backend.on("PUT /api/admin/profile/pin", { status: 204 });
    renderInApp(<ProfileScreen />);
    await sessionsList();
    expect(within(region("Manager PIN")).getByText("You haven't set a Manager PIN yet.")).toBeTruthy();

    asRole("branch_manager", { managerPin: { set: true } });
    setPin("abcabcabcabc", "424242");

    expect(await screen.findByText("Manager PIN saved.")).toBeTruthy();
    const order = backend.calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.path}`);
    expect(order).toEqual(["POST /api/admin/auth/reauth", "PUT /api/admin/profile/pin"]);
    expect(backend.callsTo("POST /api/admin/auth/reauth")[0]?.body).toEqual({ password: "abcabcabcabc" });
    expect(backend.callsTo("PUT /api/admin/profile/pin")[0]?.body).toEqual({ pin: "424242" });
    expect(await within(region("Manager PIN")).findByText("Your Manager PIN is set.")).toBeTruthy();
    expect(within(region("Manager PIN")).getByRole("button", { name: "Change PIN" })).toBeTruthy();
  });

  it("never sends the PIN when the password is wrong", async () => {
    backend.on("POST /api/admin/auth/reauth", problemReply("sign-in-failed", 401));
    renderInApp(<ProfileScreen />);
    await sessionsList();
    setPin("abcabcabcabc", "424242");
    expect(await screen.findByText("That password isn't right.")).toBeTruthy();
    expect(backend.callsTo("PUT /api/admin/profile/pin")).toHaveLength(0);
  });

  it("checks the PIN is 6 digits before spending a password check", async () => {
    renderInApp(<ProfileScreen />);
    await sessionsList();
    const form = region("Manager PIN");
    setPin("abcabcabcabc", "12ab");
    await waitFor(() => expect(within(form).getByLabelText("New PIN").getAttribute("aria-invalid")).toBe("true"));
    expect(within(form).getAllByText("A Manager PIN is 6 digits.").length).toBeGreaterThan(0);
    expect(backend.calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  });

  it("marks the PIN when the server refuses it", async () => {
    backend.on("POST /api/admin/auth/reauth", { status: 204 });
    backend.on(
      "PUT /api/admin/profile/pin",
      problemReply("validation", 400, { errors: [{ path: "pin", message: "Invalid string" }] }),
    );
    renderInApp(<ProfileScreen />);
    await sessionsList();
    setPin("abcabcabcabc", "424242");
    await waitFor(() =>
      expect(within(region("Manager PIN")).getByLabelText("New PIN").getAttribute("aria-invalid")).toBe("true"),
    );
  });

  it("shows the lockout and how long to wait when the password check is locked", async () => {
    backend.on("POST /api/admin/auth/reauth", problemReply("locked", 429, { retryAfterSeconds: 900 }));
    renderInApp(<ProfileScreen />);
    await sessionsList();
    setPin("abcabcabcabc", "424242");
    expect(await screen.findByText("Too many tries. Try again in 15 minutes.")).toBeTruthy();
    expect(backend.callsTo("PUT /api/admin/profile/pin")).toHaveLength(0);
  });
});
