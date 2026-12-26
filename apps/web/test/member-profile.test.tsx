// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemberProfileScreen } from "@/components/club/profile/profile-screen";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { ME } from "./support/club";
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
const HERE = id(5101);
const TABLET = id(5102);
const PHONE_UA = "Mozilla/5.0 (Linux; Android 15) Chrome/140.0 Mobile";

const SESSIONS = [
  {
    id: HERE,
    device: PHONE_UA,
    createdAt: "2026-12-08T09:00:00+08:00",
    lastSeenAt: "2026-12-09T10:00:00+08:00",
    current: true,
  },
  {
    id: TABLET,
    device: null,
    createdAt: "2026-12-01T20:00:00+08:00",
    lastSeenAt: "2026-12-02T21:15:00+08:00",
    current: false,
  },
];

const PASSWORD = "abcabcabcabc";
const NEW_PASSWORD = "xyzxyzxyzxyz";

const profileBody = (over: Record<string, unknown> = {}) => ({
  me: ME,
  name: "Demo Driver",
  phone: "+601100002001",
  messageLanguage: "en",
  email: null,
  pendingEmail: null,
  hasPassword: false,
  sessions: SESSIONS,
  ...over,
});

const profile = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/club/profile", { status: 200, body: profileBody(over) });

const region = (name: string) => screen.getByRole("region", { name });
const loaded = () => screen.findByRole("list", { name: "Active sessions" });
const nonGets = () => backend.calls.filter((c) => c.method !== "GET");

beforeEach(() => {
  backend.reset();
  vi.clearAllMocks();
  profile();
});

describe("the Member Profile", () => {
  it("shows the name, phone, message language and sign-in details", async () => {
    renderInApp(<MemberProfileScreen />);
    await loaded();
    const details = region("Your details");
    expect((within(details).getByLabelText("Name") as HTMLInputElement).value).toBe("Demo Driver");
    const messages = within(region("Theme and language")).getByRole("radiogroup", { name: "Message language" });
    expect((within(messages).getByRole("radio", { name: "English" }) as HTMLInputElement).checked).toBe(true);
    expect(within(region("Phone")).getByText("011-0000 2001")).toBeTruthy();
    expect(within(region("Email")).getByText("No email yet.")).toBeTruthy();
  });

  it("shows a skeleton while loading", async () => {
    let release = () => {};
    backend.on(
      "GET /api/club/profile",
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: 200, body: profileBody() });
        }),
    );
    renderInApp(<MemberProfileScreen />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/club/profile")).toHaveLength(1));
    release();
    expect(await loaded()).toBeTruthy();
  });

  it("shows the problem, its trace id and a retry", async () => {
    backend.on("GET /api/club/profile", problemReply("internal", 500));
    renderInApp(<MemberProfileScreen />);
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();

    profile();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await loaded()).toBeTruthy();
  });

  it("holds the theme and language switches", async () => {
    renderInApp(<MemberProfileScreen />);
    await loaded();
    const prefs = region("Theme and language");
    expect(within(prefs).getByRole("radiogroup", { name: "Theme" })).toBeTruthy();
    expect(within(prefs).getByRole("radiogroup", { name: "Interface language" })).toBeTruthy();
  });

  it("signs out from the end of the page", async () => {
    backend.on("POST /api/club/auth/sign-out", { status: 204 });
    renderInApp(<MemberProfileScreen />);
    await loaded();
    const buttons = screen.getAllByRole("button");
    const signOut = buttons.at(-1)!;
    expect(signOut.textContent).toBe("Sign out");

    fireEvent.click(signOut);

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/sign-in"));
    expect(nonGets().map((c) => `${c.method} ${c.path}`)).toEqual(["POST /api/club/auth/sign-out"]);
  });

  it("speaks the reader's language", async () => {
    renderInApp(<MemberProfileScreen />, "zh-CN");
    expect(await screen.findByRole("list", { name: "活跃会话" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "个人资料" })).toBeTruthy();
    expect(screen.getByText("Android 上的 Chrome")).toBeTruthy();
  });
});

describe("name and message language", () => {
  it("saves the name and shows what the server kept", async () => {
    backend.on("PUT /api/club/profile", (call) => ({
      status: 200,
      body: profileBody(call.body as Record<string, unknown>),
    }));
    renderInApp(<MemberProfileScreen />);
    await loaded();
    const details = region("Your details");

    fireEvent.change(within(details).getByLabelText("Name"), { target: { value: "Demo Driver Two" } });
    fireEvent.click(within(details).getByRole("button", { name: "Save" }));

    expect(await within(details).findByText("Saved.")).toBeTruthy();
    expect(backend.callsTo("PUT /api/club/profile")[0]?.body).toEqual({
      name: "Demo Driver Two",
      messageLanguage: "en",
    });
    expect(backend.callsTo("PUT /api/club/profile")[0]?.headers["x-requested-with"]).toBe("wg-web");
  });

  it("saves the message language at once, beside the screen language", async () => {
    backend.on("PUT /api/club/profile", (call) => ({
      status: 200,
      body: profileBody(call.body as Record<string, unknown>),
    }));
    renderInApp(<MemberProfileScreen />);
    await loaded();
    const prefs = region("Theme and language");
    const messages = within(prefs).getByRole("radiogroup", { name: "Message language" });

    fireEvent.click(within(messages).getByRole("radio", { name: "Bahasa Melayu" }));

    expect(await within(prefs).findByText("Saved.")).toBeTruthy();
    expect(backend.callsTo("PUT /api/club/profile")[0]?.body).toEqual({ name: "Demo Driver", messageLanguage: "ms" });
    expect((within(messages).getByRole("radio", { name: "Bahasa Melayu" }) as HTMLInputElement).checked).toBe(true);
  });

  it("says when the name is refused", async () => {
    backend.on(
      "PUT /api/club/profile",
      problemReply("validation", 400, { errors: [{ path: "name", message: "Too small" }] }),
    );
    renderInApp(<MemberProfileScreen />);
    await loaded();
    const details = region("Your details");
    fireEvent.change(within(details).getByLabelText("Name"), { target: { value: " " } });
    fireEvent.click(within(details).getByRole("button", { name: "Save" }));
    expect(await within(details).findByText("Enter your name.")).toBeTruthy();
  });
});

describe("theme and interface language", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.documentElement.className = "";
  });

  it("saves the theme to the Login and paints it", async () => {
    backend.on("PUT /api/club/profile/preferences", { status: 200, body: { ...ME, theme: "dark" } });
    renderInApp(<MemberProfileScreen />);
    await loaded();

    fireEvent.click(within(region("Theme and language")).getByRole("radio", { name: "Dark" }));

    await waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(true));
    expect(backend.callsTo("PUT /api/club/profile/preferences").map((c) => c.body)).toEqual([{ theme: "dark" }]);
  });

  it("saves the interface language to the Login and repaints in it", async () => {
    backend.on("PUT /api/club/profile/preferences", { status: 200, body: { ...ME, uiLanguage: "zh-CN" } });
    renderInApp(<MemberProfileScreen />);
    await loaded();

    const screenLanguage = within(region("Theme and language")).getByRole("radiogroup", { name: "Interface language" });
    fireEvent.click(within(screenLanguage).getByRole("radio", { name: "中文" }));

    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(backend.callsTo("PUT /api/club/profile/preferences").map((c) => c.body)).toEqual([{ uiLanguage: "zh-CN" }]);
  });
});

describe("changing the phone", () => {
  const askForCode = async (local = "011-0000 2002") => {
    await loaded();
    const phone = region("Phone");
    fireEvent.change(within(phone).getByRole("textbox", { name: "New mobile number" }), { target: { value: local } });
    fireEvent.click(within(phone).getByRole("button", { name: "Send code" }));
  };
  const enterCode = async (code = "424242") => {
    const phone = region("Phone");
    fireEvent.change(await within(phone).findByLabelText("6-digit code"), { target: { value: code } });
    fireEvent.click(within(phone).getByRole("button", { name: "Change phone" }));
  };

  it("sends a code to the new number, then moves to it with the code", async () => {
    backend.on("POST /api/club/profile/phone/code", { status: 202, body: { resendInSeconds: 60 } });
    backend.on("PUT /api/club/profile/phone", { status: 200, body: profileBody({ phone: "+601100002002" }) });
    renderInApp(<MemberProfileScreen />);

    await askForCode();
    expect(await within(region("Phone")).findByText("We sent a code to 011-0000 2002.")).toBeTruthy();
    await enterCode();

    expect(
      await within(region("Phone")).findByText("Your phone is now 011-0000 2002. Your other sessions were signed out."),
    ).toBeTruthy();
    expect(backend.callsTo("POST /api/club/profile/phone/code")[0]?.body).toEqual({ phone: "+601100002002" });
    expect(backend.callsTo("PUT /api/club/profile/phone")[0]?.body).toEqual({
      phone: "+601100002002",
      code: "424242",
    });
    expect(within(region("Phone")).getByText("011-0000 2002")).toBeTruthy();
  });

  it("says when the number is already theirs", async () => {
    backend.on("POST /api/club/profile/phone/code", problemReply("same-phone", 409));
    renderInApp(<MemberProfileScreen />);
    await askForCode("011-0000 2001");
    expect(await within(region("Phone")).findByText("That's already your phone number.")).toBeTruthy();
  });

  it("says how long to wait before another code", async () => {
    backend.on("POST /api/club/profile/phone/code", problemReply("too-soon", 429, { retryAfterSeconds: 42 }));
    renderInApp(<MemberProfileScreen />);
    await askForCode();
    expect(await within(region("Phone")).findByText("Wait 42s before asking for another code.")).toBeTruthy();
  });

  it("says when the code is wrong, with the tries left", async () => {
    backend.on("POST /api/club/profile/phone/code", { status: 202, body: { resendInSeconds: 60 } });
    backend.on("PUT /api/club/profile/phone", problemReply("wrong-code", 403, { attemptsLeft: 2 }));
    renderInApp(<MemberProfileScreen />);
    await askForCode();
    await enterCode("111111");
    expect(await within(region("Phone")).findByText("That code is wrong or has expired. 2 tries left.")).toBeTruthy();
  });

  it("sends the Customer to a branch when the number is someone else's", async () => {
    backend.on("POST /api/club/profile/phone/code", { status: 202, body: { resendInSeconds: 60 } });
    backend.on("PUT /api/club/profile/phone", problemReply("phone-taken", 409));
    renderInApp(<MemberProfileScreen />);
    await askForCode();
    await enterCode();
    expect(
      await within(region("Phone")).findByText(
        "That number belongs to another WG Club record. Contact a Branch and they'll sort it out.",
      ),
    ).toBeTruthy();
    expect(within(region("Phone")).getByText("011-0000 2001")).toBeTruthy();
  });
});

describe("adding or changing the email", () => {
  const SENT = "If that email can be used, we've sent it a link. Open it to finish.";

  const send = async (email: string, password?: string) => {
    await loaded();
    const form = region("Email");
    fireEvent.change(within(form).getByLabelText(/^(Email|New email)$/), { target: { value: email } });
    if (password !== undefined) {
      fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: password } });
    }
    fireEvent.click(within(form).getByRole("button", { name: "Send the link" }));
  };

  it("sends a link without a password when the Login has none, with the same answer for any email", async () => {
    backend.on("POST /api/club/profile/email", { status: 202 });
    renderInApp(<MemberProfileScreen />);
    await loaded();
    expect(within(region("Email")).queryByLabelText("Your password")).toBeNull();

    profile({ pendingEmail: "member@example.test" });
    await send("member@example.test");

    expect(await within(region("Email")).findByText(SENT)).toBeTruthy();
    expect(backend.callsTo("POST /api/club/profile/email")[0]?.body).toEqual({ email: "member@example.test" });
    expect(
      await within(region("Email")).findByText("Waiting for you to open the link sent to member@example.test."),
    ).toBeTruthy();
  });

  it("asks for the password once one is set, and sends it with the new email", async () => {
    profile({ hasPassword: true, email: { address: "member@example.test", verified: true } });
    backend.on("POST /api/club/profile/email", { status: 202 });
    renderInApp(<MemberProfileScreen />);
    await loaded();
    expect(within(region("Email")).getByText("member@example.test")).toBeTruthy();
    expect(within(region("Email")).getByText("Verified")).toBeTruthy();

    await send("other@example.test", PASSWORD);

    expect(await within(region("Email")).findByText(SENT)).toBeTruthy();
    expect(backend.callsTo("POST /api/club/profile/email")[0]?.body).toEqual({
      email: "other@example.test",
      password: PASSWORD,
    });
  });

  it("asks for the password when the server wants it, then sends it", async () => {
    backend.on("POST /api/club/profile/email", problemReply("reauth-required", 403));
    renderInApp(<MemberProfileScreen />);
    await send("member@example.test");

    const form = region("Email");
    expect(await within(form).findByText("Enter your password to change your email.")).toBeTruthy();
    backend.on("POST /api/club/profile/email", { status: 202 });
    fireEvent.change(within(form).getByLabelText("Your password"), { target: { value: PASSWORD } });
    fireEvent.click(within(form).getByRole("button", { name: "Send the link" }));

    expect(await within(form).findByText(SENT)).toBeTruthy();
    expect(backend.callsTo("POST /api/club/profile/email")[1]?.body).toEqual({
      email: "member@example.test",
      password: PASSWORD,
    });
  });

  it("says when the password is wrong", async () => {
    profile({ hasPassword: true });
    backend.on("POST /api/club/profile/email", problemReply("wrong-password", 403));
    renderInApp(<MemberProfileScreen />);
    await send("member@example.test", "abcabc");
    expect(await within(region("Email")).findByText("That isn't your password. Nothing changed.")).toBeTruthy();
    expect(within(region("Email")).queryByRole("alert")).toBeNull();
    expect(within(region("Email")).queryByText(SENT)).toBeNull();
  });

  it("says how long to wait once the password is locked", async () => {
    profile({ hasPassword: true });
    backend.on("POST /api/club/profile/email", problemReply("locked", 429, { retryAfterSeconds: 900 }));
    renderInApp(<MemberProfileScreen />);
    await send("member@example.test", PASSWORD);
    expect(await within(region("Email")).findByText("Too many tries. Try again in 15 minutes.")).toBeTruthy();
  });

  it("says when too many links were asked for", async () => {
    backend.on("POST /api/club/profile/email", problemReply("too-many-requests", 429, { retryAfterSeconds: 1800 }));
    renderInApp(<MemberProfileScreen />);
    await send("member@example.test");
    expect(await within(region("Email")).findByText("Too many links asked for. Try again in 30 minutes.")).toBeTruthy();
  });
});

describe("the password", () => {
  it("sets a first password without a current one", async () => {
    backend.on("PUT /api/club/profile/password", { status: 204 });
    renderInApp(<MemberProfileScreen />);
    await loaded();
    const form = region("Password");
    expect(within(form).queryByLabelText("Current password")).toBeNull();

    profile({ hasPassword: true, sessions: [SESSIONS[0]] });
    fireEvent.change(within(form).getByLabelText("New password"), { target: { value: NEW_PASSWORD } });
    fireEvent.click(within(form).getByRole("button", { name: "Set password" }));

    expect(await within(form).findByText("Password set. Your other sessions were signed out.")).toBeTruthy();
    expect(backend.callsTo("PUT /api/club/profile/password")[0]?.body).toEqual({ newPassword: NEW_PASSWORD });
    await waitFor(async () => expect(within(await loaded()).getAllByRole("listitem")).toHaveLength(1));
    expect(within(form).getByLabelText("Current password")).toBeTruthy();
  });

  it("changes it with the current one", async () => {
    profile({ hasPassword: true });
    backend.on("PUT /api/club/profile/password", { status: 204 });
    renderInApp(<MemberProfileScreen />);
    await loaded();
    const form = region("Password");
    fireEvent.change(within(form).getByLabelText("Current password"), { target: { value: PASSWORD } });
    fireEvent.change(within(form).getByLabelText("New password"), { target: { value: NEW_PASSWORD } });
    fireEvent.click(within(form).getByRole("button", { name: "Change password" }));

    expect(await within(form).findByText("Password changed. Your other sessions were signed out.")).toBeTruthy();
    expect(backend.callsTo("PUT /api/club/profile/password")[0]?.body).toEqual({
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
  });

  it("says when the current one is wrong", async () => {
    profile({ hasPassword: true });
    backend.on("PUT /api/club/profile/password", problemReply("wrong-password", 403));
    renderInApp(<MemberProfileScreen />);
    await loaded();
    const form = region("Password");
    fireEvent.change(within(form).getByLabelText("Current password"), { target: { value: "abcabc" } });
    fireEvent.change(within(form).getByLabelText("New password"), { target: { value: NEW_PASSWORD } });
    fireEvent.click(within(form).getByRole("button", { name: "Change password" }));
    expect(await within(form).findByText("That isn't your current password.")).toBeTruthy();
  });
});

describe("sessions", () => {
  it("lists the Member App sessions, this one marked", async () => {
    renderInApp(<MemberProfileScreen />);
    const rows = within(await loaded()).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText("This session")).toBeTruthy();
    expect(within(rows[0]!).getByText("Chrome on Android")).toBeTruthy();
    expect(within(rows[1]!).getByText("Unknown device")).toBeTruthy();
    expect(screen.getByText("Every browser signed in to WG Club as you.")).toBeTruthy();
  });

  it("ends another session", async () => {
    backend.on("POST /api/club/profile/sessions/{id}/revoke", { status: 204 });
    renderInApp(<MemberProfileScreen />);
    const rows = within(await loaded()).getAllByRole("listitem");

    profile({ sessions: [SESSIONS[0]] });
    fireEvent.click(within(rows[1]!).getByRole("button", { name: "End session" }));

    await waitFor(async () => expect(within(await loaded()).getAllByRole("listitem")).toHaveLength(1));
    expect(backend.callsTo("POST /api/club/profile/sessions/{id}/revoke")[0]?.path).toBe(
      `/api/club/profile/sessions/${TABLET}/revoke`,
    );
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("leaves signing out of this session to the page's one Sign out button", async () => {
    renderInApp(<MemberProfileScreen />);
    const rows = within(await loaded()).getAllByRole("listitem");
    expect(within(rows[0]!).queryByRole("button")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Sign out" })).toHaveLength(1);
  });

  it("signs out everywhere", async () => {
    backend.on("POST /api/club/auth/sign-out-everywhere", { status: 204 });
    renderInApp(<MemberProfileScreen />);
    await loaded();
    fireEvent.click(screen.getByRole("button", { name: "Sign out everywhere" }));
    expect(nonGets()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Yes, sign out everywhere" }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/sign-in"));
    expect(nonGets().map((c) => `${c.method} ${c.path}`)).toEqual(["POST /api/club/auth/sign-out-everywhere"]);
  });
});
