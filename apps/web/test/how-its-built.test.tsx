// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DemoHub } from "@/components/demo/demo-hub";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { setTestEnv } from "./support/env";
import { startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { STAFF } from "./support/personas";
import { renderInApp } from "./support/render";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/demo/how-its-built",
  notFound: () => {
    throw new Error("not found");
  },
}));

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
  setTestEnv({ DEMO_MODE: "true" });
});

async function renderPage(locale: "en" | "ms" | "zh-CN" = "en") {
  const { default: HowItsBuiltPage } = await import("@/app/root/demo/how-its-built/page");
  return renderInApp(HowItsBuiltPage(), locale);
}

type Manifest = {
  packageManager?: string;
  engines?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};
const manifest = (path: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, "../../..", path, "package.json"), "utf8")) as Manifest;

// every exact pin the repo really uses, read from the package files themselves
function realPins() {
  const pins = new Map<string, string>();
  for (const path of [".", "apps/web", "apps/api", "apps/e2e", "packages/contract"]) {
    const m = manifest(path);
    for (const [name, version] of Object.entries({ ...m.dependencies, ...m.devDependencies })) {
      if (!version.startsWith("workspace:")) pins.set(name, version);
    }
  }
  const root = manifest(".");
  pins.set("pnpm", root.packageManager!.split("@")[1]!);
  return { pins, node: root.engines!.node! };
}

describe("How it's built and run", () => {
  it("draws the architecture: three sites, two apps, Postgres, S3-compatible storage and the run-due endpoint", async () => {
    await renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "How it's built and run" })).toBeTruthy();
    const architecture = screen.getByRole("region", { name: "Architecture" });
    for (const part of ["Three sites", "Two apps", "PostgreSQL", "S3-compatible storage", "The run-due endpoint"]) {
      expect(within(architecture).getByRole("heading", { name: part })).toBeTruthy();
    }
    expect(within(architecture).getByText("POST /api/internal/run-due")).toBeTruthy();
    expect(within(architecture).getByText(/Browsers never call the backend directly/)).toBeTruthy();
  });

  it("lists the security baseline as a checklist", async () => {
    await renderPage();
    const checklist = within(screen.getByRole("region", { name: "Security checklist" })).getAllByRole("listitem");
    expect(checklist.length).toBeGreaterThanOrEqual(10);
    expect(checklist.map((i) => i.textContent)).toContain(
      "The server works out every price, discount, total and Points amount. Money sent by a browser is refused.",
    );
    expect(checklist.map((i) => i.textContent)).toContain(
      "Passwords are hashed with argon2id. Session tokens are random, and only their hash is stored.",
    );
  });

  it("claims the backups are real", async () => {
    await renderPage();
    expect(
      within(screen.getByRole("region", { name: "Backups" })).getByText(
        "Backups are real: daily copies of the database and the photo bucket, kept off the host for 7 days, and a restore is rehearsed before the demo.",
      ),
    ).toBeTruthy();
  });

  it("shows the versions the repo really pins", async () => {
    await renderPage();
    const table = screen.getByRole("table", { name: "Pinned versions" });
    const rows = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((r) =>
        within(r)
          .getAllByRole("cell")
          .map((c) => c.textContent),
      );
    const { pins, node } = realPins();
    for (const [name, version] of rows) {
      if (name === "Node") expect(node).toContain(version);
      else expect(pins.get(name!), name).toBe(version);
    }
    const shown = rows.map(([name]) => name);
    for (const name of ["next", "react", "hono", "drizzle-orm", "pg", "sharp", "@aws-sdk/client-s3", "pnpm"]) {
      expect(shown).toContain(name);
    }
  });

  it("exists only in Demo Mode", async () => {
    setTestEnv({ DEMO_MODE: "false" });
    await expect(renderPage()).rejects.toThrow("not found");
  });

  it.each([
    ["ms", "Cara ia dibina dan dijalankan", "Versi yang dipin"],
    ["zh-CN", "构建与运行方式", "固定版本"],
  ] as const)("reads in %s too", async (locale, title, versions) => {
    await renderPage(locale);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(screen.getByRole("table", { name: versions })).toBeTruthy();
  });

  it("is linked from the Demo Hub", async () => {
    backend.on("GET /api/demo/personas", { status: 200, body: { personas: STAFF } });
    renderInApp(<DemoHub origins={{ club: "http://club.localhost:3000", admin: "http://admin.localhost:3000" }} />);
    expect(screen.getByRole("link", { name: "How it's built and run" }).getAttribute("href")).toBe(
      "/demo/how-its-built",
    );
  });
});
