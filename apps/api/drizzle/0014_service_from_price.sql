ALTER TABLE "service" ADD COLUMN "from_sen" integer;--> statement-breakpoint
ALTER TABLE "service" ADD CONSTRAINT "service_from_price" CHECK ("service"."from_sen" > 0);