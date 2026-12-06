import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSignedIn } from "@/components/sign-in/shared";
import { ThemeProvider } from "@/components/theme";

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => vi.unstubAllGlobals());

function signedInHandler() {
  let handler: ReturnType<typeof useSignedIn> | undefined;
  function Probe() {
    handler = useSignedIn();
    return null;
  }
  renderToStaticMarkup(
    <ThemeProvider initial="light">
      <Probe />
    </ThemeProvider>,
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
});
