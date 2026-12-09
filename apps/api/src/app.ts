import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { OpenAPIHono } from "@hono/zod-openapi";
import { HTTPException } from "hono/http-exception";
import { healthRoute, runDueRoute } from "@wg/contract";
import type { AuditWriter } from "./audit.js";
import type { CacheRefresher } from "./cache.js";
import { adjustmentRoutes } from "./adjustments/routes.js";
import { auditLogRoutes } from "./audit-log/routes.js";
import { authRoutes } from "./auth/routes.js";
import { bookingChangeRoutes } from "./bookings/changes.js";
import { checkoutRoutes } from "./bookings/checkouts.js";
import { bookingRoutes } from "./bookings/routes.js";
import { staffBookingRoutes } from "./bookings/staff.js";
import type { Login as Actor } from "./auth/permissions.js";
import { checkInRoutes } from "./jobs/check-in.js";
import { clubJobRoutes } from "./jobs/club.js";
import { detailerRoutes } from "./jobs/detailer.js";
import { jobListRoutes } from "./jobs/lists.js";
import { jobReadRoutes } from "./jobs/reads.js";
import { staffJobRoutes } from "./jobs/staff-job.js";
import { clubBillRoutes } from "./jobs/club-bill.js";
import { collectRoutes } from "./jobs/collect.js";
import { counterRoutes } from "./jobs/counter.js";
import { qcRoutes } from "./jobs/qc.js";
import { jobRoutes } from "./jobs/routes.js";
import { clubRoutes } from "./club/routes.js";
import { memberRoutes } from "./club/member.js";
import { memberProfileRoutes } from "./club/profile.js";
import { notificationRoutes } from "./club/notifications.js";
import { referralRoutes } from "./club/referral.js";
import { clubPointsRoutes } from "./club/points-read.js";
import { rewardRoutes } from "./club/rewards.js";
import { voucherCancelRoutes } from "./club/voucher-cancel.js";
import { walletRoutes } from "./club/vouchers.js";
import type { Auth } from "./auth/sessions.js";
import { bookingMoveRoutes } from "./board/moves.js";
import { boardRoutes } from "./board/routes.js";
import { branchRoutes } from "./branches/routes.js";
import type { Clock } from "./clock.js";
import { isSite } from "./config.js";
import type { Config, Site } from "./config.js";
import type { Db } from "./db/client.js";
import { accessGate } from "./demo/access.js";
import type { DemoReset } from "./demo/reset.js";
import { demoRoutes } from "./demo/routes.js";
import type { RunDue } from "./due/runner.js";
import type { KeyRejections } from "./http/key-rejections.js";
import { keyMatches } from "./http/keys.js";
import { problem } from "./http/problem.js";
import type { Outbox } from "./messages/outbox.js";
import { publicRoutes } from "./public/routes.js";
import { adminQuotationRoutes } from "./quotations/admin.js";
import { clubQuotationRoutes } from "./quotations/club.js";
import { inspectionVisitRoutes } from "./quotations/inspection.js";
import { refundRoutes } from "./refunds/routes.js";
import { reportExportRoutes } from "./reports/exports.js";
import { reportRoutes } from "./reports/routes.js";
import { settingsRoutes } from "./settings/routes.js";
import { showroomRoutes } from "./showroom/routes.js";
import { customerRoutes } from "./customers/routes.js";
import { clubUploadRoutes, uploadRoutes } from "./uploads/routes.js";
import { walkInRoutes } from "./walk-ins/routes.js";
import type { Storage } from "./uploads/storage.js";

export type AppEnv = {
  Variables: {
    traceId: string;
    site: Site;
    clientIp: string | undefined;
    // set by the session check on club and admin routes
    auth: Auth;
    // set on signed-in club routes
    member: Actor;
  };
};

// public reads are open to every site, public changes come from root only
const SITE_FOR_AREA = { public: "root", demo: "any", club: "club", admin: "admin" } as const;
type Area = keyof typeof SITE_FOR_AREA;
const isArea = (value: string | undefined): value is Area => !!value && Object.hasOwn(SITE_FOR_AREA, value);

export type Deps = {
  runDue: RunDue;
  keyRejections: KeyRejections;
  db: Db;
  clock: Clock;
  audit: AuditWriter;
  outbox: Outbox;
  cache: CacheRefresher;
  demoReset?: DemoReset | undefined;
  storage: Storage;
};

export function createApp(config: Config, deps: Deps) {
  const app = new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        const errors = result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
        return problem(c, 400, "validation", { errors });
      }
    },
  });

  app.use("*", async (c, next) => {
    c.set("traceId", randomUUID());
    await next();
    c.res.headers.set("Cache-Control", "private, no-store");
    c.res.headers.set("X-Content-Type-Options", "nosniff");
  });

  // /api/internal/* never comes through apps/web, its routes check their own key
  app.use("/api/*", async (c, next) => {
    if (c.req.path.startsWith("/api/internal/")) return next();
    if (!keyMatches(c.req.header("x-wg-key"), config.apiKey)) {
      deps.keyRejections.record("api", { traceId: c.get("traceId"), path: c.req.path });
      return problem(c, 401, "unauthorized");
    }

    const site = c.req.header("x-wg-site");
    if (!isSite(site)) return problem(c, 403, "forbidden");
    c.set("site", site);

    const area = c.req.path.split("/")[2];
    const reading = c.req.method === "GET" || c.req.method === "HEAD";
    if (!isArea(area) || (area === "demo" && !config.demoMode)) return problem(c, 404, "not-found");
    const allowed = SITE_FOR_AREA[area];
    if (allowed !== "any" && allowed !== site && !(area === "public" && reading)) return problem(c, 403, "forbidden");
    if (
      !reading &&
      (c.req.header("origin") !== config.origins[site] || c.req.header("x-requested-with") !== "wg-web")
    ) {
      return problem(c, 403, "forbidden");
    }

    const ip = c.req.header("x-wg-client-ip");
    c.set("clientIp", ip && isIP(ip) ? ip : undefined);
    await next();
  });

  if (config.demo) {
    app.use("/api/*", accessGate(config, config.demo, deps.db, deps.clock.realNow));
    demoRoutes(app, config, config.demo, deps);
  }
  authRoutes(app, config, deps);
  uploadRoutes(app, deps);
  publicRoutes(app, deps);
  memberRoutes(app);
  bookingRoutes(app, deps);
  checkoutRoutes(app, deps);
  bookingChangeRoutes(app, config, deps);
  staffBookingRoutes(app, config, deps);
  checkInRoutes(app, deps);
  jobRoutes(app, config, deps);
  detailerRoutes(app, deps);
  qcRoutes(app, config, deps);
  clubJobRoutes(app, deps);
  clubBillRoutes(app, deps);
  counterRoutes(app, deps);
  collectRoutes(app, deps);
  jobReadRoutes(app, deps);
  staffJobRoutes(app, deps);
  jobListRoutes(app, deps);
  clubUploadRoutes(app, deps);
  clubQuotationRoutes(app, deps);
  adminQuotationRoutes(app, deps);
  inspectionVisitRoutes(app, deps);
  boardRoutes(app, deps);
  bookingMoveRoutes(app, deps);
  walkInRoutes(app, deps);
  branchRoutes(app, deps);
  clubRoutes(app, config, deps);
  memberProfileRoutes(app, config, deps);
  referralRoutes(app, config, deps);
  notificationRoutes(app, deps);
  clubPointsRoutes(app, deps);
  rewardRoutes(app, config, deps);
  voucherCancelRoutes(app, deps);
  walletRoutes(app, config, deps);
  reportRoutes(app, deps);
  reportExportRoutes(app, deps);
  adjustmentRoutes(app, config, deps);
  refundRoutes(app, config, deps);
  auditLogRoutes(app, deps);
  showroomRoutes(app, config, deps);
  customerRoutes(app, config, deps);
  settingsRoutes(app, deps);

  app.openapi(healthRoute, (c) => c.json({ status: "ok" as const }, 200));

  app.openapi(runDueRoute, async (c) => {
    const auth = c.req.header("authorization");
    const given = auth?.startsWith("Bearer ") ? auth.slice(7) : undefined;
    if (!keyMatches(given, config.schedulerKey)) {
      deps.keyRejections.record("scheduler", { traceId: c.get("traceId"), path: c.req.path });
      return problem(c, 401, "unauthorized");
    }
    const status = await deps.runDue();
    return c.json({ status }, status === "done" ? 200 : 202);
  });

  app.notFound((c) => problem(c, 404, "not-found"));
  app.onError((err, c) => {
    // malformed JSON, wrong content type and the like are the caller's fault, not a crash
    if (err instanceof HTTPException && err.status < 500) {
      return problem(c, err.status, err.status === 415 ? "unsupported-media-type" : "bad-request");
    }
    // stack only: driver errors can carry row values in their other fields
    console.error(c.get("traceId"), err instanceof Error ? err.stack : "non-Error thrown");
    return problem(c, 500, "internal");
  });

  return app;
}
