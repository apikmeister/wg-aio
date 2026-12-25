ALTER TABLE "listing" ADD COLUMN "listed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "was_price_sen" integer;--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "price_cut_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "listing" ADD CONSTRAINT "listing_price_cut" CHECK (("listing"."was_price_sen" IS NULL) = ("listing"."price_cut_at" IS NULL));--> statement-breakpoint
UPDATE "listing" SET "listed_at" = "created_at" WHERE "published";
