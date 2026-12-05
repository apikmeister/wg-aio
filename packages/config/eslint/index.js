// Shared ESLint flat configs for the WG Platform workspace.
//   base         TypeScript rules for every package
//   webBoundary  apps/web only: forbids importing backend code (spec §3.1, ADR 0006)
import { dirname, resolve, sep } from "node:path";
import tseslint from "typescript-eslint";

/** True when `specifier`, imported from `filename`, points at the backend app. */
function isBackendImport(specifier, filename) {
  if (specifier === "@wg/api" || specifier.startsWith("@wg/api/")) return true;
  if (!specifier.startsWith(".")) return false;
  const parts = resolve(dirname(filename), specifier).split(sep);
  return parts.some((part, i) => part === "apps" && parts[i + 1] === "api");
}

const noBackendImport = {
  meta: {
    type: "problem",
    docs: { description: "apps/web must not import backend code; use the @wg/contract client instead." },
    messages: {
      backend: "apps/web may not import backend code ({{source}}). Call the backend through the @wg/contract client.",
    },
    schema: [],
  },
  create(context) {
    const check = (node) => {
      if (
        node &&
        node.type === "Literal" &&
        typeof node.value === "string" &&
        isBackendImport(node.value, context.filename)
      ) {
        context.report({ node, messageId: "backend", data: { source: node.value } });
      }
    };
    return {
      ImportDeclaration: (n) => check(n.source),
      ExportNamedDeclaration: (n) => check(n.source),
      ExportAllDeclaration: (n) => check(n.source),
      ImportExpression: (n) => check(n.source),
      CallExpression: (n) => {
        if (n.callee.type === "Identifier" && n.callee.name === "require") check(n.arguments[0]);
      },
    };
  },
};

const wgPlugin = { meta: { name: "wg" }, rules: { "no-backend-import": noBackendImport } };

const SOURCES = ["**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"];

export const base = [
  {
    ignores: ["**/dist/**", "**/.next/**", "**/generated/**", "**/node_modules/**", "**/.turbo/**", "**/next-env.d.ts"],
  },
  ...tseslint.configs.recommended,
];

export const webBoundary = [
  {
    files: SOURCES,
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { ecmaFeatures: { jsx: true } },
      sourceType: "module",
    },
    plugins: { wg: wgPlugin },
    rules: { "wg/no-backend-import": "error" },
  },
];
