import createClient from "openapi-fetch";
import type { ClientOptions } from "openapi-fetch";
import type { paths } from "../generated/schema.js";

export type { paths };
// plain lists, safe for browser bundles
export { SIZE_CLASSES } from "./enums.js";

export function createApiClient(options: ClientOptions) {
  return createClient<paths>(options);
}
