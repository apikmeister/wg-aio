// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { securityBaseline } from "./support/accountability";
import { setTestEnv } from "./support/env";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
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
const baseline = (over: Record<string, unknown> = {}) =>
  backend.on("GET /api/public/security-baseline", { status: 200, body: { ...securityBaseline(), ...over } });

beforeEach(() => {
  backend.reset();
  setTestEnv({ DEMO_MODE: "true" });
  baseline();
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
const repoFile = (path: string) => readFileSync(resolve(import.meta.dirname, "../../..", path), "utf8");
const manifest = (path: string) => JSON.parse(repoFile(`${path}/package.json`)) as Manifest;

// every package the stack's version table names
const SPEC_PACKAGES = [
  "Node",
  "pnpm",
  "turbo",
  "typescript",
  "typescript-eslint",
  "eslint-config-next",
  "hono",
  "@hono/node-server",
  "zod",
  "@hono/zod-openapi",
  "openapi-typescript",
  "openapi-fetch",
  "next",
  "react",
  "@tanstack/react-query",
  "tailwindcss",
  "@heroui/react",
  "@heroui/styles",
  "PostgreSQL",
  "drizzle-orm",
  "drizzle-kit",
  "pg",
  "@types/pg",
  "next-intl",
  "@node-rs/argon2",
  "@yudiel/react-qr-scanner",
  "qrcode",
  "@types/qrcode",
  "sharp",
  "@aws-sdk/client-s3",
  "@aws-sdk/s3-request-presigner",
  "@aws-sdk/s3-presigned-post",
  "vitest",
  "@testcontainers/postgresql",
  "@playwright/test",
];

// every exact pin the repo really uses, read from the package files themselves
function realPins() {
  const pins = new Map<string, string>();
  for (const path of [".", "apps/web", "apps/api", "apps/e2e", "packages/contract", "packages/config"]) {
    const m = manifest(path);
    for (const [name, version] of Object.entries({ ...m.dependencies, ...m.devDependencies })) {
      if (!version.startsWith("workspace:")) pins.set(name, version);
    }
  }
  const root = manifest(".");
  pins.set("pnpm", root.packageManager!.split("@")[1]!);
  const postgres = /postgres:(\d+)/.exec(repoFile("apps/e2e/support/stack.ts"))![1]!;
  return { pins, node: /\d+/.exec(root.engines!.node!)![0], postgres };
}

// the table is folded away until asked for
const openVersions = (name = /^Show all \d+ packages$/) => {
  const trigger = screen.getByRole("button", { name });
  if (trigger.getAttribute("aria-expanded") !== "true") fireEvent.click(trigger);
};

const versionRows = () => {
  openVersions();
  return within(screen.getByRole("table", { name: "Pinned versions" }))
    .getAllByRole("row")
    .slice(1)
    .map((r) =>
      within(r)
        .getAllByRole("cell")
        .map((c) => c.textContent ?? ""),
    );
};

describe("How it's built and run", () => {
  it("draws the architecture: three sites, two apps, Postgres, S3-compatible storage and the run-due endpoint", async () => {
    await renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "How it's built and run" })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "What it means for you" })).getAllByRole("listitem")).toHaveLength(
      4,
    );
    const architecture = screen.getByRole("region", { name: "Architecture" });
    for (const part of ["Three sites", "Two apps", "PostgreSQL", "S3-compatible storage", "The run-due endpoint"]) {
      expect(within(architecture).getByRole("heading", { name: part })).toBeTruthy();
    }
    expect(within(architecture).getByText("POST /api/internal/run-due")).toBeTruthy();
    expect(within(architecture).getByText(/Browsers never call the backend directly/)).toBeTruthy();
  });

  it("lists the security baseline as a checklist, with the server's own numbers", async () => {
    baseline({ signInLockout: { attempts: 6, addressAttempts: 25, minutes: 15 } });
    await renderPage();
    const region = screen.getByRole("region", { name: "Security checklist" });
    const checklist = await within(region).findAllByRole("listitem");
    expect(checklist.length).toBeGreaterThanOrEqual(10);
    const lines = checklist.map((i) => i.textContent);
    expect(lines).toContain(
      "The server works out every price, discount, total and Points amount. Money sent by a browser is refused.",
    );
    expect(lines).toContain(
      "Passwords are hashed with argon2id. Session tokens are random, and only their hash is stored.",
    );
    expect(lines).toContain(
      "Sign-in locks after 6 wrong passwords for one sign-in name, or 25 from one network address, and never says whether an account exists.",
    );
  });

  it("shows the checklist loading, and a retry when the baseline can't be read", async () => {
    backend.on("GET /api/public/security-baseline", problemReply("internal", 500));
    await renderPage();
    const region = screen.getByRole("region", { name: "Security checklist" });
    expect(within(region).getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(await within(region).findByText("Trace ID: trace-0000")).toBeTruthy();
    baseline();
    fireEvent.click(within(region).getByRole("button", { name: "Try again" }));
    expect((await within(region).findAllByRole("listitem")).length).toBeGreaterThanOrEqual(10);
  });

  it("claims the backups are real", async () => {
    await renderPage();
    expect(
      within(screen.getByRole("region", { name: "Backups" })).getByText(
        "Backups are real: daily copies of the database and the photo bucket, kept off the host for 7 days, and a restore is rehearsed before the demo.",
      ),
    ).toBeTruthy();
  });

  it("keeps the version table folded until asked for", async () => {
    await renderPage();
    expect(screen.queryByRole("table", { name: "Pinned versions" })).toBeNull();
    openVersions();
    expect(screen.getByRole("table", { name: "Pinned versions" })).toBeTruthy();
  });

  it("shows the versions the repo really pins", async () => {
    await renderPage();
    const { pins, node, postgres } = realPins();
    const rows = versionRows();
    for (const [name = "", version = ""] of rows) {
      if (name === "Node") expect(version).toBe(`${node} LTS`);
      else if (name === "PostgreSQL") expect(version.split(/\D+/)).toContain(postgres);
      else expect(pins.get(name), name).toBe(version);
    }
  });

  it("leaves out none of the stack's packages that the repo pins", async () => {
    await renderPage();
    const { pins } = realPins();
    const shown = versionRows().map(([name]) => name);
    const pinned = SPEC_PACKAGES.filter((name) => name === "Node" || name === "PostgreSQL" || pins.has(name));
    expect(pinned.filter((name) => !shown.includes(name))).toEqual([]);
    expect(versionRows()).toContainEqual(["PostgreSQL", "17 or 18", expect.any(String)]);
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
    openVersions(/pakej|软件包/);
    expect(screen.getByRole("table", { name: versions })).toBeTruthy();
  });
});
