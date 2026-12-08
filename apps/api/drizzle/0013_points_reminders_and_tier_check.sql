ALTER TABLE "customer" ADD COLUMN "tier_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "points_lot" ADD COLUMN "expiry_reminded_days" smallint;--> statement-breakpoint
ALTER TABLE "voucher" ADD COLUMN "reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "points_lot" ADD CONSTRAINT "points_lot_expiry_reminded" CHECK ("points_lot"."expiry_reminded_days" IN (30, 7));