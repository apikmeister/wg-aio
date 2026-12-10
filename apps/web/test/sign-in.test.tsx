// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { screen, waitFor, within } from "@testing-library/react";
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
