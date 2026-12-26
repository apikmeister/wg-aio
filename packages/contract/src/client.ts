import createClient from "openapi-fetch";
import type { ClientOptions } from "openapi-fetch";
import type { components, paths } from "../generated/schema.js";

export type { components, paths };
// plain lists, safe for browser bundles
export {
  ADJUSTMENT_CATEGORIES,
  AUDIT_ACTIONS,
  CAR_BODIES,
  CAR_CONDITIONS,
  CAR_FEATURES,
  DETAILER_STAGES,
  DRIVES,
  FUELS,
  GEARBOXES,
  PAYMENT_METHODS,
  SERVICE_HISTORIES,
  SIZE_CLASSES,
} from "./enums.js";
export type { AuditAction } from "./enums.js";
export { NEW_ARRIVAL_DAYS, PRICE_CUT_DAYS, SEARCH_MAX, SEARCH_MIN, TERMS_TEXT_MAX } from "./limits.js";

export function createApiClient(options: ClientOptions) {
  return createClient<paths>(options);
}
