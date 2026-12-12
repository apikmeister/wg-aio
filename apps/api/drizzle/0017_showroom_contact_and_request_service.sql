ALTER TABLE "company" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "address" jsonb;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "map_url" text;--> statement-breakpoint
ALTER TABLE "quotation_request" ADD COLUMN "service_id" uuid;--> statement-breakpoint
ALTER TABLE "quotation_request" ADD CONSTRAINT "quotation_request_service_id_service_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."service"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quotation_request_service_id_index" ON "quotation_request" USING btree ("service_id");--> statement-breakpoint
ALTER TABLE "company" ADD CONSTRAINT "company_phone_e164" CHECK ("company"."phone" ~ '^\+[1-9][0-9]{7,14}$');--> statement-breakpoint
-- the showroom shares the Kota Damansara Branch's address; the phone is a fake one
UPDATE "company" SET
  "phone" = COALESCE("phone", '+601100000404'),
  "address" = COALESCE("address", '{"en": "No. 2, Jalan PJU 3/43, Sunway Damansara Technology Park, 47810 Petaling Jaya", "ms": "No. 2, Jalan PJU 3/43, Sunway Damansara Technology Park, 47810 Petaling Jaya", "zh-CN": "No. 2, Jalan PJU 3/43, Sunway Damansara Technology Park, 47810 Petaling Jaya"}'::jsonb),
  "map_url" = COALESCE("map_url", 'https://www.google.com/maps/search/?api=1&query=No.%202%2C%20Jalan%20PJU%203%2F43%2C%20Sunway%20Damansara%20Technology%20Park%2C%2047810%20Petaling%20Jaya')
WHERE "code" = 'wg_automotives';