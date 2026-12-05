import { describe, expect, it } from "vitest";
import { buildOpenApiDocument } from "../src/index.js";

describe("the contract's OpenAPI document", () => {
  it("is OpenAPI 3.1 and lists GET /api/internal/health, whose 200 response is the shared HealthResponse schema", () => {
    const doc = buildOpenApiDocument();

    expect(doc.openapi).toBe("3.1.0");
    const health = doc.paths?.["/api/internal/health"]?.get;
    expect(health).toBeDefined();
    const response = health?.responses?.["200"] as { content: Record<string, { schema: { $ref?: string } }> };
    expect(response.content["application/json"]?.schema).toEqual({ $ref: "#/components/schemas/HealthResponse" });
    expect(doc.components?.schemas?.["HealthResponse"]).toMatchObject({
      type: "object",
      properties: { status: { type: "string", enum: ["ok"] } },
      required: ["status"],
    });
  });
});
