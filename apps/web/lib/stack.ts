// the exact pins from the package files, shown on the How it's built page; a test keeps them in step
export type StackArea = "runtime" | "backend" | "contract" | "frontend" | "tests";

// a version the host picks is one of a pair, written out in the reader's language
export type Pin =
  { area: StackArea; name: string; version: string } | { area: StackArea; name: string; either: [string, string] };

export const PINNED: Pin[] = [
  { area: "runtime", name: "Node", version: "24 LTS" },
  { area: "runtime", name: "pnpm", version: "12.26.0" },
  { area: "runtime", name: "turbo", version: "2.11.13" },
  { area: "runtime", name: "typescript", version: "6.0.3" },
  { area: "runtime", name: "typescript-eslint", version: "8.74.0" },
  { area: "runtime", name: "eslint-config-next", version: "16.5.0" },
  { area: "backend", name: "hono", version: "4.13.23" },
  { area: "backend", name: "@hono/node-server", version: "2.1.11" },
  { area: "backend", name: "@hono/zod-openapi", version: "1.6.4" },
  { area: "backend", name: "zod", version: "4.6.7" },
  { area: "backend", name: "PostgreSQL", either: ["17", "18"] },
  { area: "backend", name: "drizzle-orm", version: "0.45.4" },
  { area: "backend", name: "drizzle-kit", version: "0.31.11" },
  { area: "backend", name: "pg", version: "8.23.1" },
  { area: "backend", name: "@types/pg", version: "8.23.1" },
  { area: "backend", name: "sharp", version: "0.35.5" },
  { area: "backend", name: "qrcode", version: "1.5.4" },
  { area: "backend", name: "@types/qrcode", version: "1.5.6" },
  { area: "backend", name: "@aws-sdk/client-s3", version: "3.1175.0" },
  { area: "backend", name: "@aws-sdk/s3-request-presigner", version: "3.1175.0" },
  { area: "backend", name: "@aws-sdk/s3-presigned-post", version: "3.1175.0" },
  { area: "contract", name: "openapi-typescript", version: "7.13.0" },
  { area: "contract", name: "openapi-fetch", version: "0.17.0" },
  { area: "frontend", name: "next", version: "16.5.0" },
  { area: "frontend", name: "react", version: "19.3.1" },
  { area: "frontend", name: "@tanstack/react-query", version: "5.108.2" },
  { area: "frontend", name: "tailwindcss", version: "4.3.5" },
  { area: "frontend", name: "@heroui/react", version: "3.2.7" },
  { area: "frontend", name: "@heroui/styles", version: "3.2.7" },
  { area: "frontend", name: "next-intl", version: "4.15.3" },
  { area: "tests", name: "vitest", version: "5.1.2" },
  { area: "tests", name: "@testcontainers/postgresql", version: "12.2.2" },
  { area: "tests", name: "@playwright/test", version: "1.65.1" },
];
