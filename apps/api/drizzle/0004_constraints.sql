-- Bookings and Jobs both claim Bay time here, so one constraint covers both
ALTER TABLE "bay_claim" ADD CONSTRAINT "bay_claim_no_overlap" EXCLUDE USING gist ("bay_id" WITH =, "time_range" WITH &&);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO wg_app;
--> statement-breakpoint
-- append-only
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_log", "points_movement", "points_movement_lot" FROM wg_app;
