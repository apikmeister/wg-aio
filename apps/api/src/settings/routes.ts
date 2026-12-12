import type { OpenAPIHono } from "@hono/zod-openapi";
import type { AppEnv, Deps } from "../app.js";
import { baySettingsRoutes } from "./bays.js";
import { bookingTermsRoutes } from "./booking-terms.js";
import { branchHoursRoutes } from "./branch-hours.js";
import { branchServicesRoutes } from "./branch-services.js";
import { careReminderRoutes } from "./care-reminder.js";
import { closedDatesRoutes } from "./closed-dates.js";
import { clubSettingsRoutes } from "./club.js";
import { rateSettingsRoutes } from "./rates.js";
import { rewardSettingsRoutes } from "./rewards.js";
import { showroomContactRoutes } from "./showroom-contact.js";

export function settingsRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  bookingTermsRoutes(app, deps);
  clubSettingsRoutes(app, deps);
  rateSettingsRoutes(app, deps);
  branchHoursRoutes(app, deps);
  closedDatesRoutes(app, deps);
  baySettingsRoutes(app, deps);
  branchServicesRoutes(app, deps);
  careReminderRoutes(app, deps);
  rewardSettingsRoutes(app, deps);
  showroomContactRoutes(app, deps);
}
