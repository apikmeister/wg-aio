CREATE TYPE "public"."car_body" AS ENUM('sedan', 'hatchback', 'suv', 'mpv', 'coupe', 'convertible', 'wagon', 'pickup', 'van');--> statement-breakpoint
CREATE TYPE "public"."car_condition" AS ENUM('used', 'recond', 'new');--> statement-breakpoint
CREATE TYPE "public"."drive" AS ENUM('fwd', 'rwd', 'awd');--> statement-breakpoint
CREATE TYPE "public"."fuel" AS ENUM('petrol', 'diesel', 'hybrid', 'plug_in_hybrid', 'electric');--> statement-breakpoint
CREATE TYPE "public"."gearbox" AS ENUM('automatic', 'manual');--> statement-breakpoint
CREATE TYPE "public"."service_history" AS ENUM('full_dealer', 'full', 'partial', 'none');--> statement-breakpoint
-- bodies and gearboxes were typed by hand; anything unrecognised becomes a sedan or an automatic
ALTER TABLE "listing" ALTER COLUMN "body" SET DATA TYPE "public"."car_body" USING (CASE lower(regexp_replace("body", '[^A-Za-z]', '', 'g')) WHEN 'saloon' THEN 'sedan' WHEN 'hatchback' THEN 'hatchback' WHEN 'hatch' THEN 'hatchback' WHEN 'suv' THEN 'suv' WHEN 'mpv' THEN 'mpv' WHEN 'coupe' THEN 'coupe' WHEN 'convertible' THEN 'convertible' WHEN 'cabriolet' THEN 'convertible' WHEN 'wagon' THEN 'wagon' WHEN 'estate' THEN 'wagon' WHEN 'pickup' THEN 'pickup' WHEN 'pickuptruck' THEN 'pickup' WHEN 'van' THEN 'van' ELSE 'sedan' END)::"public"."car_body";--> statement-breakpoint
ALTER TABLE "listing" ALTER COLUMN "transmission" SET DATA TYPE "public"."gearbox" USING (CASE WHEN lower("transmission") LIKE 'man%' THEN 'manual' ELSE 'automatic' END)::"public"."gearbox";--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "loan_rate_bp" smallint DEFAULT 300 NOT NULL;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "loan_down_pct" smallint DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "loan_years" smallint DEFAULT 9 NOT NULL;--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "variant" text;--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "condition" "car_condition" DEFAULT 'used' NOT NULL;--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "registered_year" smallint;--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "engine_cc" integer;--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "power_hp" smallint;--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "fuel" "fuel";--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "gears" smallint;--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "drive" "drive";--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "seats" smallint;--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "doors" smallint;--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "owners" smallint;--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "service_history" "service_history";--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "warranty_until" date;--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "import_country" text;--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "auction_grade" text;--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "features" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "listing" ADD COLUMN "features_other" jsonb;--> statement-breakpoint
ALTER TABLE "listing" ADD CONSTRAINT "listing_recond_only" CHECK ("listing"."condition" = 'recond' OR ("listing"."import_country" IS NULL AND "listing"."auction_grade" IS NULL));