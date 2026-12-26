// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ClubSignIn } from "@/components/sign-in/club-sign-in";
import { useSignedIn } from "@/components/sign-in/shared";
import { ThemeProvider } from "@/components/theme";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { catalogueBody } from "./support/public-site";
import { renderInApp } from "./support/render";

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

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
  backend.on("GET /api/public/catalogue", { status: 200, body: catalogueBody() });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const waiting = () => screen.findByRole("region", { name: "Waiting for you" });

describe("what's waiting behind sign-in", () => {
  it("names the Services and size a Booking hand-off carries, from the public catalogue", async () => {
    renderInApp(<ClubSignIn returnTo="/book?size=L&services=fine_polish,ceramic_coating&total=1" />);
    const card = await waiting();
    expect(await within(card).findByText("Fine Polish")).toBeTruthy();
    expect(within(card).getByText("Ceramic Coating")).toBeTruthy();
    expect(within(card).getByText("Size: Large")).toBeTruthy();
    expect(within(card).getByText("Sign in, and your Booking opens with these picked.")).toBeTruthy();
    expect(within(card).queryByText(/RM/)).toBeNull();
  });

  it("names the Service a Quotation Request hand-off carries", async () => {
    renderInApp(<ClubSignIn returnTo="/quotes/new?service=partial_ppf" />, "ms");
    const card = await screen.findByRole("region", { name: "Menanti anda" });
    expect(await within(card).findByText("PPF Separa")).toBeTruthy();
  });

  it("says only what's next while the catalogue can't name the picks", async () => {
    backend.on("GET /api/public/catalogue", problemReply("internal", 500));
    renderInApp(<ClubSignIn returnTo="/book?services=fine_polish,ceramic_coating" />);
    const card = await waiting();
    expect(within(card).getByText("Sign in, and booking opens next.")).toBeTruthy();
    await waitFor(() => expect(backend.callsTo("GET /api/public/catalogue")).toHaveLength(1));
    expect(within(card).getByText("Sign in, and booking opens next.")).toBeTruthy();
    expect(within(card).queryByText(/with these picked/)).toBeNull();
    expect(within(card).queryByRole("list")).toBeNull();
  });

  it("still says what's next when the hand-off carries nothing", async () => {
    renderInApp(<ClubSignIn returnTo="/book" />);
    expect(within(await waiting()).getByText("Sign in, and booking opens next.")).toBeTruthy();
  });

  it("shows nothing for any other page", async () => {
    for (const returnTo of ["/garage", "/bookings?services=fine_polish", null]) {
      const { unmount } = renderInApp(<ClubSignIn returnTo={returnTo} />);
      expect(screen.getByRole("button", { name: "Send code" })).toBeTruthy();
      expect(screen.queryByRole("region", { name: "Waiting for you" })).toBeNull();
      unmount();
    }
    expect(backend.callsTo("GET /api/public/catalogue")).toHaveLength(0);
  });
});

function signedInHandler(returnTo: string | null = null) {
  let handler: ReturnType<typeof useSignedIn> | undefined;
  function Probe() {
    handler = useSignedIn(returnTo);
    return null;
  }
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={{}}>
      <ThemeProvider initial="light">
        <Probe />
      </ThemeProvider>
    </NextIntlClientProvider>,
  );
  return handler!;
}

function fakeDocument() {
  const cookies: string[] = [];
  const classes = new Set(["light", "wg-light"]);
  vi.stubGlobal("document", {
    set cookie(value: string) {
      cookies.push(value);
    },
    documentElement: {
      classList: { toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)) },
    },
  });
  return { cookies, classes };
}

describe("signing in", () => {
  it("keeps the Login's language and theme in their cookies, and paints the theme", () => {
    const signedIn = signedInHandler();
    const { cookies, classes } = fakeDocument();

    signedIn({ uiLanguage: "zh-CN", theme: "dark" });

    expect(cookies.map((c) => c.split(";")[0])).toEqual(["__Host-wg_lang=zh-CN", "__Host-wg_theme=dark"]);
    expect([...classes].sort()).toEqual(["dark", "wg-dark"]);
    expect(router.replace).toHaveBeenCalledWith("/");
    expect(router.refresh).toHaveBeenCalled();
  });

  it("goes back to the page that asked for sign-in, query and all, but never off the site", () => {
    fakeDocument();
    signedInHandler("/book?size=M&services=fine_polish")({ uiLanguage: "en", theme: "light" });
    expect(router.replace).toHaveBeenLastCalledWith("/book?size=M&services=fine_polish");
    signedInHandler("//evil.example/book")({ uiLanguage: "en", theme: "light" });
    expect(router.replace).toHaveBeenLastCalledWith("/");
  });
});

describe("a Referral code at sign-up", () => {
  const ME = { uiLanguage: "en", theme: "light" };
  const verified = (referral?: string) => {
    backend.on("POST /api/club/auth/otp", { status: 202, body: { resendInSeconds: 60 } });
    backend.on("POST /api/club/auth/verify", { status: 200, body: { ...ME, ...(referral ? { referral } : {}) } });
  };
  async function toCodeStep(returnTo: string | null) {
    renderInApp(<ClubSignIn returnTo={returnTo} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Mobile number" }), { target: { value: "11-0000 9999" } });
    fireEvent.click(screen.getByRole("button", { name: "Send code" }));
    fireEvent.change(await screen.findByLabelText("6-digit code"), { target: { value: "123456" } });
  }
  const signIn = () => fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
  const sent = () =>
    backend.callsTo("POST /api/club/auth/verify").map((c) => (c.body as { referral?: unknown }).referral);

  it("sends the one a friend's link brought", async () => {
    verified("applied");
    await toCodeStep("/book?size=M&ref=K7RW2MPA");
    expect((screen.getByRole("textbox", { name: "Referral code" }) as HTMLInputElement).value).toBe("K7RW2MPA");
    signIn();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/book?size=M&ref=K7RW2MPA"));
    expect(sent()).toEqual([{ code: "K7RW2MPA", via: "link" }]);
  });

  it("takes one typed in, and says why it didn't count before going on", async () => {
    verified("unknown-code");
    await toCodeStep(null);
    fireEvent.click(screen.getByRole("button", { name: "Have a Referral code?" }));
    const field = screen.getByRole("textbox", { name: "Referral code" });
    fireEvent.change(field, { target: { value: "k7rw" } });
    signIn();
    expect(screen.getByText("A Referral code has 8 letters and numbers.")).toBeTruthy();
    fireEvent.change(field, { target: { value: "k7rw2mpb" } });
    signIn();
    expect(await screen.findByText("You're signed in, but Referral code K7RW2MPB wasn't used.")).toBeTruthy();
    expect(sent()).toEqual([{ code: "K7RW2MPB", via: "code_at_signup" }]);
    expect(router.replace).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(router.replace).toHaveBeenCalledWith("/");
  });

  it("sends none when nobody gave one", async () => {
    verified();
    await toCodeStep(null);
    signIn();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(sent()).toEqual([undefined]);
  });
});
