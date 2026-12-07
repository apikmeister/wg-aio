ALTER TABLE "job" ADD COLUMN "tier_discount_pct" smallint;--> statement-breakpoint
ALTER TABLE "voucher" ADD COLUMN "used_value_sen" integer;--> statement-breakpoint
ALTER TABLE "job" ADD CONSTRAINT "job_tier_discount_pct" CHECK ("job"."tier_discount_pct" BETWEEN 0 AND 100);--> statement-breakpoint
ALTER TABLE "voucher" ADD CONSTRAINT "voucher_used_value" CHECK ("voucher"."used_value_sen" >= 0);