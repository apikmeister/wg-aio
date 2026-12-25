DROP INDEX "job_vehicle_id_index";--> statement-breakpoint
DROP INDEX "audit_log_demo_at_index";--> statement-breakpoint
DROP INDEX "notification_customer_id_index";--> statement-breakpoint
DROP INDEX "points_movement_customer_id_at_index";--> statement-breakpoint
CREATE INDEX "job_customer_newest" ON "job" USING btree ("customer_id",lower("occupied_range") DESC,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "job_vehicle_newest" ON "job" USING btree ("vehicle_id",lower("occupied_range") DESC,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "audit_log_demo_at_id_index" ON "audit_log" USING btree ("demo_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "notification_customer_id_created_at_id_index" ON "notification" USING btree ("customer_id","created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "points_lot_qualifying" ON "points_lot" USING btree ("customer_id","earned_at") WHERE "points_lot"."qualifying";--> statement-breakpoint
CREATE INDEX "points_movement_customer_id_at_id_index" ON "points_movement" USING btree ("customer_id","at" DESC NULLS FIRST,"id" DESC NULLS FIRST);