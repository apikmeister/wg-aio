// One file per entry: Node resolving ~700 modules one at a time was most of the cold start.
import { rm } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const apiDir = fileURLToPath(new URL("..", import.meta.url));

export async function bundle(outdir = resolve(apiDir, "dist")) {
  await rm(outdir, { recursive: true, force: true });
  await build({
    absWorkingDir: apiDir,
    entryPoints: ["src/server.ts", "src/serverless.ts", "src/migrate.ts"],
    outdir,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    sourcemap: true,
    // sharp loads a native binary per platform; pg-native is optional and never installed
    external: ["sharp", "pg-native"],
    // bundled CommonJS still calls require()
    banner: {
      js: "import { createRequire as __wgRequire } from 'node:module'; const require = __wgRequire(import.meta.url);",
    },
    logLevel: "warning",
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await bundle();
