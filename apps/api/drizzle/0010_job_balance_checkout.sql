ALTER TABLE "online_checkout" ADD COLUMN "voucher_id" uuid;--> statement-breakpoint
ALTER TABLE "online_checkout" ADD CONSTRAINT "online_checkout_voucher_id_voucher_id_fk" FOREIGN KEY ("voucher_id") REFERENCES "public"."voucher"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "online_checkout_voucher_id_index" ON "online_checkout" USING btree ("voucher_id");--> statement-breakpoint
CREATE UNIQUE INDEX "online_checkout_open_job" ON "online_checkout" USING btree ("job_id") WHERE "online_checkout"."status" = 'open';--> statement-breakpoint
ALTER TABLE "online_checkout" ADD CONSTRAINT "online_checkout_voucher" CHECK ("online_checkout"."voucher_id" IS NULL OR "online_checkout"."purpose" = 'job_balance');