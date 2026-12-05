import { resolve } from "node:path";
import { Linter } from "eslint";
import { describe, expect, it } from "vitest";
import { webBoundary } from "../eslint/index.js";

const repo = resolve(import.meta.dirname, "..", "..", "..");
const webFile = resolve(repo, "apps/web/app/(club)/garage/page.tsx");
const linter = new Linter({ configType: "flat", cwd: repo });
const errorsFor = (code: string, file = webFile) =>
  linter.verify(code, webBoundary, file).filter((m) => m.ruleId === "wg/no-backend-import");

describe("apps/web may not import backend code", () => {
  it("flags a relative import that reaches into apps/api", () => {
    expect(errorsFor(`import { db } from "../../../../api/src/db/client";`)).toHaveLength(1);
  });

  it("flags the backend package by name, including subpaths", () => {
    expect(errorsFor(`import app from "@wg/api";`)).toHaveLength(1);
    expect(errorsFor(`export { schema } from "@wg/api/db/schema";`)).toHaveLength(1);
  });

  it("flags dynamic imports and require calls with a literal path", () => {
    expect(errorsFor(`const m = await import("@wg/api");`)).toHaveLength(1);
    expect(errorsFor(`const m = require("../../../../api/src/app");`)).toHaveLength(1);
  });

  it("allows the contract package and the frontend's own files", () => {
    expect(
      errorsFor(
        `import { createApiClient } from "@wg/contract/client";\nimport { Card } from "../../components/card";`,
      ),
    ).toHaveLength(0);
  });

  it("does not mistake similarly named folders for the backend", () => {
    expect(errorsFor(`import { x } from "./api/route-helpers";\nimport { y } from "@wg/api-docs";`)).toHaveLength(0);
  });
});
