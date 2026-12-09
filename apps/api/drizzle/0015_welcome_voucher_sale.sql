ALTER TABLE "voucher" ADD COLUMN "issued_for_car_sale_id" uuid;--> statement-breakpoint
ALTER TABLE "voucher" ADD CONSTRAINT "voucher_issued_for_car_sale_id_car_sale_id_fk" FOREIGN KEY ("issued_for_car_sale_id") REFERENCES "public"."car_sale"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "voucher_issued_for_car_sale_id_index" ON "voucher" USING btree ("issued_for_car_sale_id");--> statement-breakpoint
ALTER TABLE "voucher" ADD CONSTRAINT "voucher_issued_for_sale" CHECK ("voucher"."issued_for_car_sale_id" IS NULL OR "voucher"."kind" = 'welcome_ceramic');