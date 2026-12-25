import type { NextConfig } from "next";
import { realpathSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import createNextIntlPlugin from "next-intl/plugin";
import { SECURITY_HEADERS } from "./lib/server/security";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

// packages can live in a store that worktrees share, which Turbopack only reads from inside its root
const repo = fileURLToPath(new URL("../..", import.meta.url));
function buildRoot() {
  const next = realpathSync(resolve(repo, "apps/web/node_modules/next"));
  let root = resolve(repo);
  while (relative(root, next).startsWith("..")) root = dirname(root);
  return root;
}

const config: NextConfig = {
  outputFileTracingRoot: buildRoot(),
  poweredByHeader: false,
  reactStrictMode: true,
  output: "standalone",
  // proxy.ts covers pages and /api; this covers the static files it skips
  async headers() {
    return [
      {
        source: "/_next/:path*",
        headers: Object.entries(SECURITY_HEADERS).map(([key, value]) => ({ key, value })),
      },
    ];
  },
};

export default withNextIntl(config);
