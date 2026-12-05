import createClient from "openapi-fetch";
import type { ClientOptions } from "openapi-fetch";
import type { paths } from "../generated/schema.js";

export type { paths };

export function createApiClient(options: ClientOptions) {
  return createClient<paths>(options);
}
