// @vitest-environment jsdom
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminSignIn } from "@/components/sign-in/admin-sign-in";
import { ClubSignIn } from "@/components/sign-in/club-sign-in";
import { ForgotPassword } from "@/components/sign-in/forgot-password";
import { PasswordFromLink } from "@/components/sign-in/password-from-link";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { renderInApp } from "./support/render";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }) }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});
beforeEach(() => backend.reset());

const TOKEN = "link-token-aaaaaaaaaaaaaaaaaaaa";
const PASSWORD = "abcabcabcabc";
const CARD = {
  app: "WG Admin",
  title: "Choose a new password",
  lead: "Setting a new password signs you out everywhere.",
};
const GONE = "This link has expired or was already used";
const INCOMPLETE = "This link is incomplete";

const typePassword = (value = PASSWORD) =>
  fireEvent.change(screen.getByLabelText("New password"), { target: { value } });

describe("setting a password from a link", () => {
  for (const [kind, route] of [
    ["invite", "POST /api/admin/auth/invite/accept"],
    ["reset", "POST /api/admin/auth/reset"],
  ] as const) {
    it(`sends the ${kind} link's token with the new password, then points to sign-in`, async () => {
      backend.on(route, { status: 204 });
      renderInApp(<PasswordFromLink kind={kind} site="admin" token={TOKEN} card={CARD} />);

      typePassword();
      fireEvent.click(screen.getByRole("button", { name: "Set password" }));

      expect(await screen.findByText("Your password is set.")).toBeTruthy();
      const [call] = backend.callsTo(route);
      expect(call?.body).toEqual({ token: TOKEN, password: PASSWORD });
      expect(call?.headers["x-requested-with"]).toBe("wg-web");
      expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/sign-in");
      expect(screen.queryByLabelText("New password")).toBeNull();
    });
  }

  it("says which password rule the server found broken", async () => {
    backend.on(
      "POST /api/admin/auth/reset",
      problemReply("weak-password", 400, { errors: [{ path: "password", message: "too-short" }] }),
    );
    renderInApp(<PasswordFromLink kind="reset" site="admin" token={TOKEN} card={CARD} />);
    typePassword("abcabc");
    fireEvent.click(screen.getByRole("button", { name: "Set password" }));
    expect(await screen.findByText("That's too short.")).toBeTruthy();

    backend.on(
      "POST /api/admin/auth/reset",
      problemReply("weak-password", 400, { errors: [{ path: "password", message: "common" }] }),
    );
    typePassword("password12");
    fireEvent.click(screen.getByRole("button", { name: "Set password" }));
    expect(await screen.findByText("That's one of the most common passwords.")).toBeTruthy();
    expect(screen.getByLabelText("New password")).toBeTruthy();
  });

  it("turns a used or expired link into a way to ask for a new one, or go back to sign-in", async () => {
    backend.on("POST /api/admin/auth/invite/accept", problemReply("invalid-token", 400));
    renderInApp(<PasswordFromLink kind="invite" site="admin" token={TOKEN} card={CARD} />);
    expect(screen.getByRole("heading", { level: 1, name: "Choose a new password" })).toBeTruthy();
    typePassword();
    fireEvent.click(screen.getByRole("button", { name: "Set password" }));

    // the title says what's wrong instead of still asking for a password
    expect(await screen.findByRole("heading", { level: 1, name: GONE })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Choose a new password" })).toBeNull();
    expect(screen.getByText("Ask whoever invited you for a new invite, or ask for a password link here.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ask for a new link" }).getAttribute("href")).toBe("/forgot");
    expect(screen.getByRole("link", { name: "Back to sign-in" }).getAttribute("href")).toBe("/sign-in");
    expect(screen.queryByLabelText("New password")).toBeNull();
  });

  it("calls a link with no token incomplete, not used, without asking the server", () => {
    renderInApp(<PasswordFromLink kind="reset" site="admin" token={null} card={CARD} />);
    expect(screen.getByRole("heading", { level: 1, name: INCOMPLETE })).toBeTruthy();
    expect(screen.getByText(/Part of the link is missing/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to sign-in" }).getAttribute("href")).toBe("/sign-in");
    expect(backend.calls).toHaveLength(0);
  });

  it("treats a token the server can't read as an incomplete link", async () => {
    backend.on(
      "POST /api/admin/auth/reset",
      problemReply("validation", 400, { errors: [{ path: "token", message: "Too small" }] }),
    );
    renderInApp(<PasswordFromLink kind="reset" site="admin" token="short" card={CARD} />);
    typePassword();
    fireEvent.click(screen.getByRole("button", { name: "Set password" }));
    expect(await screen.findByRole("heading", { level: 1, name: INCOMPLETE })).toBeTruthy();
  });

  it("shows the problem and its trace id when the server fails, and keeps the form", async () => {
    backend.on("POST /api/admin/auth/reset", problemReply("internal", 500));
    renderInApp(<PasswordFromLink kind="reset" site="admin" token={TOKEN} card={CARD} />);
    typePassword();
    fireEvent.click(screen.getByRole("button", { name: "Set password" }));
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();
    expect(screen.getByLabelText("New password")).toBeTruthy();
  });

  it("speaks the reader's language", () => {
    renderInApp(<PasswordFromLink kind="invite" site="admin" token={TOKEN} card={CARD} />, "ms");
    expect(screen.getByLabelText("Kata laluan baharu")).toBeTruthy();
  });
});

describe("forgot password", () => {
  it("is linked from the Staff sign-in form", () => {
    renderInApp(<AdminSignIn />);
    expect(screen.getByRole("link", { name: "Forgot your password?" }).getAttribute("href")).toBe("/forgot");
  });

  const SENT = "If we know that email or phone, we've sent it a link to set a new password.";

  it("gives the same answer for any email or phone, and sends phones in full form", async () => {
    backend.on("POST /api/admin/auth/forgot", { status: 202 });
    renderInApp(<ForgotPassword site="admin" />);

    fireEvent.change(screen.getByLabelText("Email or phone"), { target: { value: "011-0000 3001" } });
    fireEvent.click(screen.getByRole("button", { name: "Send the link" }));
    expect(await screen.findByText(SENT)).toBeTruthy();
    expect(backend.callsTo("POST /api/admin/auth/forgot")[0]?.body).toEqual({ identifier: "+601100003001" });
    expect(screen.getByRole("link", { name: "Back to sign-in" }).getAttribute("href")).toBe("/sign-in");
  });

  it("points at the Dev Inbox in Demo Mode", async () => {
    backend.on("POST /api/admin/auth/forgot", { status: 202 });
    renderInApp(<ForgotPassword site="admin" inboxHref="http://root.test/demo/inbox" />);
    fireEvent.change(screen.getByLabelText("Email or phone"), { target: { value: "nobody@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Send the link" }));
    expect(await screen.findByText(SENT)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the Dev Inbox" }).getAttribute("href")).toBe(
      "http://root.test/demo/inbox",
    );
  });

  it("says when to try again after too many requests", async () => {
    backend.on("POST /api/admin/auth/forgot", problemReply("too-many-requests", 429, { retryAfterSeconds: 300 }));
    renderInApp(<ForgotPassword site="admin" />);
    fireEvent.change(screen.getByLabelText("Email or phone"), { target: { value: "farid@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Send the link" }));
    expect(await screen.findByText("Too many requests. Try again in 5 minutes.")).toBeTruthy();
    expect(screen.queryByText(SENT)).toBeNull();
  });

  it("asks for an email or phone the server can read", async () => {
    backend.on(
      "POST /api/admin/auth/forgot",
      problemReply("validation", 400, { errors: [{ path: "identifier", message: "Invalid input" }] }),
    );
    renderInApp(<ForgotPassword site="admin" />);
    fireEvent.change(screen.getByLabelText("Email or phone"), { target: { value: "not an address" } });
    fireEvent.click(screen.getByRole("button", { name: "Send the link" }));
    expect(await screen.findByText("Enter the email address or phone number you sign in with.")).toBeTruthy();
  });
});

// the button stays on; pressing it with a field empty says which one
describe("a sign-in form with something missing", () => {
  const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
  const enabled = (name: string) => {
    const button = screen.getByRole("button", { name });
    expect(button.hasAttribute("disabled") || button.getAttribute("data-disabled") === "true").toBe(false);
  };

  it("on staff sign-in, names each empty field", async () => {
    renderInApp(<AdminSignIn />);
    enabled("Sign in");
    press("Sign in");
    expect(await screen.findByText("Enter your email or phone.")).toBeTruthy();
    expect(screen.getByText("Enter your password.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Email or phone"), { target: { value: "owner@example.test" } });
    await waitFor(() => expect(screen.queryByText("Enter your email or phone.")).toBeNull());
    expect(backend.calls).toHaveLength(0);
  });

  it("on WG Club, asks for the number before sending a code", async () => {
    renderInApp(<ClubSignIn />);
    enabled("Send code");
    press("Send code");
    expect(await screen.findByText("Enter your mobile number.")).toBeTruthy();
    expect(backend.calls).toHaveLength(0);
  });

  it("on WG Club, asks for the whole code before checking it", async () => {
    backend.on("POST /api/club/auth/otp", { status: 202, body: { resendInSeconds: 30 } });
    renderInApp(<ClubSignIn />);
    fireEvent.change(screen.getByLabelText("Mobile number"), { target: { value: "11-0000 1004" } });
    press("Send code");
    fireEvent.change(await screen.findByLabelText("6-digit code"), { target: { value: "123" } });
    press("Sign in");
    expect(await screen.findByText("Enter all 6 digits of the code.")).toBeTruthy();
    expect(backend.callsTo("POST /api/club/auth/verify")).toHaveLength(0);
  });

  it("on WG Club by email, names each empty field", async () => {
    renderInApp(<ClubSignIn />);
    fireEvent.click(screen.getByRole("radio", { name: "Email" }));
    press("Sign in");
    expect(await screen.findByText("Enter your email.")).toBeTruthy();
    expect(screen.getByText("Enter your password.")).toBeTruthy();
    expect(backend.calls).toHaveLength(0);
  });

  it("asking for a reset link", async () => {
    renderInApp(<ForgotPassword site="club" />);
    enabled("Send the link");
    press("Send the link");
    expect(await screen.findByText("Enter the email you sign in with.")).toBeTruthy();
    expect(backend.calls).toHaveLength(0);
  });

  it("setting a password from a link", async () => {
    renderInApp(<PasswordFromLink kind="reset" site="admin" token={TOKEN} card={CARD} />);
    enabled("Set password");
    press("Set password");
    expect(await screen.findByText("Enter a new password.")).toBeTruthy();
    expect(backend.calls).toHaveLength(0);
  });
});
