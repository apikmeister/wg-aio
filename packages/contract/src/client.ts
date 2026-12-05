// The typed REST client for apps/web, generated from the contract (ADR 0006). Types come from generated/schema.d.ts.
import createClient from "openapi-fetch";
import type { ClientOptions } from "openapi-fetch";
import type { paths } from "../generated/schema.js";

export type { paths };

export function createApiClient(options: ClientOptions) {
  return createClient<paths>(options);
}
