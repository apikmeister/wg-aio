ALTER TABLE "company" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "address" jsonb;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "map_url" text;--> statement-breakpoint
ALTER TABLE "quotation_request" ADD COLUMN "service_id" uuid;--> statement-breakpoint
ALTER TABLE "quotation_request" ADD CONSTRAINT "quotation_request_service_id_service_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."service"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quotation_request_service_id_index" ON "quotation_request" USING btree ("service_id");--> statement-breakpoint
ALTER TABLE "company" ADD CONSTRAINT "company_phone_e164" CHECK ("company"."phone" ~ '^\+[1-9][0-9]{7,14}$');