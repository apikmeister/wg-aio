ALTER TABLE "job_event" ALTER COLUMN "by_login_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "clash_job_id" uuid;--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "no_show_undone_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "walk_in_entry" ADD COLUMN "mileage_km" integer;--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_clash_job_id_job_id_fk" FOREIGN KEY ("clash_job_id") REFERENCES "public"."job"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "booking_clash_job_id_index" ON "booking" USING btree ("clash_job_id");--> statement-breakpoint
ALTER TABLE "walk_in_entry" ADD CONSTRAINT "walk_in_mileage" CHECK ("walk_in_entry"."mileage_km" >= 0);