// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ClubSignIn } from "@/components/sign-in/club-sign-in";
import { ForgotPassword } from "@/components/sign-in/forgot-password";
import { PasswordFromLink } from "@/components/sign-in/password-from-link";
import { VerifyEmail } from "@/components/sign-in/verify-email";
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

const TOKEN = "link-token-bbbbbbbbbbbbbbbbbbbb";
const PASSWORD = "abcabcabcabc";
const GONE = "This link has expired or was already used";
const INCOMPLETE = "This link is incomplete";
const VERIFY_CARD = {
  app: "WG Club",
  title: "Verify your email",
  lead: "One tap confirms the email you added in WG Club.",
};
const RESET_CARD = {
  app: "WG Club",
  title: "Choose a new password",
  lead: "Setting a new password signs you out everywhere.",
};

describe("verifying an email from its link", () => {
  const confirm = () => fireEvent.click(screen.getByRole("button", { name: "Verify my email" }));

  it("sends the link's token only when asked, then says it's done", async () => {
    backend.on("POST /api/club/auth/verify-email", { status: 204 });
    renderInApp(<VerifyEmail token={TOKEN} card={VERIFY_CARD} />);
    expect(backend.calls).toHaveLength(0);

    confirm();

    expect(await screen.findByText("Your email is verified.")).toBeTruthy();
    // the response doesn't say whether a password is set, so the words fit either way
    expect(
      screen.getByText(
        "You can now sign in with this email and your password. No password yet? Set one in your Profile.",
      ),
    ).toBeTruthy();
    const [call] = backend.callsTo("POST /api/club/auth/verify-email");
    expect(call?.body).toEqual({ token: TOKEN });
    expect(call?.headers["x-requested-with"]).toBe("wg-web");
    expect(screen.getByRole("link", { name: "Open WG Club" }).getAttribute("href")).toBe("/");
  });

  it("calls a link with no token incomplete, without asking the server", () => {
    renderInApp(<VerifyEmail token={null} card={VERIFY_CARD} />);
    expect(screen.getByRole("heading", { level: 1, name: INCOMPLETE })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Verify your email" })).toBeNull();
    expect(screen.getByRole("link", { name: "Go to your Profile" }).getAttribute("href")).toBe("/profile");
    expect(screen.getByRole("link", { name: "Back to sign-in" }).getAttribute("href")).toBe("/sign-in");
    expect(backend.calls).toHaveLength(0);
  });

  it("turns a used, expired or taken link into a way to ask again", async () => {
    backend.on("POST /api/club/auth/verify-email", problemReply("invalid-token", 400));
    renderInApp(<VerifyEmail token={TOKEN} card={VERIFY_CARD} />);
    confirm();
    expect(await screen.findByRole("heading", { level: 1, name: GONE })).toBeTruthy();
    expect(screen.getByText("Add the email again from your Profile to get a new link.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Verify my email" })).toBeNull();
  });

  it("treats a token the server can't read as an incomplete link", async () => {
    backend.on(
      "POST /api/club/auth/verify-email",
      problemReply("validation", 400, { errors: [{ path: "token", message: "Too small" }] }),
    );
    renderInApp(<VerifyEmail token="short" card={VERIFY_CARD} />);
    confirm();
    expect(await screen.findByRole("heading", { level: 1, name: INCOMPLETE })).toBeTruthy();
  });

  it("shows the problem and its trace id when the server fails, and keeps the button", async () => {
    backend.on("POST /api/club/auth/verify-email", problemReply("internal", 500));
    renderInApp(<VerifyEmail token={TOKEN} card={VERIFY_CARD} />);
    confirm();
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(screen.getByText(/trace-0000/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Verify my email" })).toBeTruthy();
  });

  it("speaks the reader's language", () => {
    renderInApp(<VerifyEmail token={TOKEN} card={VERIFY_CARD} />, "ms");
    expect(screen.getByRole("button", { name: "Sahkan e-mel saya" })).toBeTruthy();
  });
});

describe("setting a password from a club link", () => {
  const setPassword = () => {
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: PASSWORD } });
    fireEvent.click(screen.getByRole("button", { name: "Set password" }));
  };

  it("sends the token with the new password to the club, then points to sign-in", async () => {
    backend.on("POST /api/club/auth/reset", { status: 204 });
    renderInApp(<PasswordFromLink kind="reset" site="club" token={TOKEN} card={RESET_CARD} />);
    setPassword();
    expect(await screen.findByText("Your password is set.")).toBeTruthy();
    expect(backend.callsTo("POST /api/club/auth/reset")[0]?.body).toEqual({ token: TOKEN, password: PASSWORD });
    expect(backend.callsTo("POST /api/admin/auth/reset")).toHaveLength(0);
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/sign-in");
  });

  it("turns a used or expired link into a way to ask for a new one", async () => {
    backend.on("POST /api/club/auth/reset", problemReply("invalid-token", 400));
    renderInApp(<PasswordFromLink kind="reset" site="club" token={TOKEN} card={RESET_CARD} />);
    setPassword();
    expect(await screen.findByRole("heading", { level: 1, name: GONE })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Ask for a new link" }).getAttribute("href")).toBe("/forgot");
    expect(screen.getByRole("link", { name: "Back to sign-in" }).getAttribute("href")).toBe("/sign-in");
  });

  it("calls a link with no token incomplete, without asking the server", () => {
    renderInApp(<PasswordFromLink kind="reset" site="club" token={null} card={RESET_CARD} />);
    expect(screen.getByRole("heading", { level: 1, name: INCOMPLETE })).toBeTruthy();
    expect(backend.calls).toHaveLength(0);
  });
});

describe("forgot password on the club site", () => {
  const SENT = "If that email signs in to WG Club, we've sent it a link to set a new password.";
  const ask = (email: string) => {
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: email } });
    fireEvent.click(screen.getByRole("button", { name: "Send the link" }));
  };

  it("gives the same answer for any email, and asks the club", async () => {
    backend.on("POST /api/club/auth/forgot", { status: 202 });
    const first = renderInApp(<ForgotPassword site="club" />);
    ask(" member@example.test ");
    expect(await screen.findByText(SENT)).toBeTruthy();
    const known = first.container.textContent;
    first.unmount();

    renderInApp(<ForgotPassword site="club" />);
    ask("nobody@example.test");
    expect(await screen.findByText(SENT)).toBeTruthy();
    expect(document.body.textContent).toBe(known);

    expect(backend.callsTo("POST /api/club/auth/forgot").map((c) => c.body)).toEqual([
      { email: "member@example.test" },
      { email: "nobody@example.test" },
    ]);
    expect(backend.callsTo("POST /api/admin/auth/forgot")).toHaveLength(0);
    expect(screen.getByRole("link", { name: "Back to sign-in" }).getAttribute("href")).toBe("/sign-in");
  });

  it("points at the Dev Inbox in Demo Mode", async () => {
    backend.on("POST /api/club/auth/forgot", { status: 202 });
    renderInApp(<ForgotPassword site="club" inboxHref="http://root.test/demo/inbox" />);
    ask("member@example.test");
    expect(await screen.findByText(SENT)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the Dev Inbox" }).getAttribute("href")).toBe(
      "http://root.test/demo/inbox",
    );
  });

  it("says when to try again after too many requests", async () => {
    backend.on("POST /api/club/auth/forgot", problemReply("too-many-requests", 429, { retryAfterSeconds: 300 }));
    renderInApp(<ForgotPassword site="club" />);
    ask("member@example.test");
    expect(await screen.findByText("Too many requests. Try again in 5 minutes.")).toBeTruthy();
    expect(screen.queryByText(SENT)).toBeNull();
  });

  it("asks for an email the server can read", async () => {
    backend.on(
      "POST /api/club/auth/forgot",
      problemReply("validation", 400, { errors: [{ path: "email", message: "Invalid email" }] }),
    );
    renderInApp(<ForgotPassword site="club" />);
    ask("not an address");
    expect(await screen.findByText("Enter the email address you sign in with.")).toBeTruthy();
  });

  it("is linked from the club's email sign-in", () => {
    renderInApp(<ClubSignIn />);
    fireEvent.click(screen.getByRole("radio", { name: "Email" }));
    expect(screen.getByRole("link", { name: "Forgot your password?" }).getAttribute("href")).toBe("/forgot");
  });
});
