import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@\//, replacement: here("./") },
      // the real package throws outside a React server build
      { find: /^server-only$/, replacement: here("./test/support/empty.ts") },
    ],
  },
  test: {
    // bundle the UI libraries once, instead of loading hundreds of files again for every test file
    deps: {
      optimizer: {
        client: {
          enabled: true,
          include: [
            "@heroui/react",
            "@heroui/styles",
            "@tanstack/react-query",
            "@testing-library/react",
            "next-intl",
            "react-aria",
            "react-aria-components",
          ],
        },
      },
    },
    include: ["test/**/*.test.{ts,tsx}"],
    setupFiles: ["test/support/browser-setup.ts"],
    // some tests render a page both as the server and as the browser, which only happens here
    onConsoleLog: (log) => !log.includes("Detected multiple renderers concurrently"),
  },
});
