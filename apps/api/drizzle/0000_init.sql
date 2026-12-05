CREATE TABLE "audit_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"action" text NOT NULL,
	"actor_login_id" uuid,
	"approver_login_id" uuid,
	"branch_id" uuid,
	"customer_id" uuid,
	"target_type" text,
	"target_id" uuid,
	"before" jsonb,
	"after" jsonb,
	"reason" text,
	"ip_hash" text,
	"real_at" timestamp with time zone NOT NULL,
	"demo_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "demo_state" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"clock_offset_ms" bigint DEFAULT 0 NOT NULL,
	"seeded_at" timestamp with time zone,
	CONSTRAINT "demo_state_single_row" CHECK ("demo_state"."id" = 1)
);
--> statement-breakpoint
CREATE INDEX "audit_log_demo_at_index" ON "audit_log" USING btree ("demo_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_log_actor_login_id_demo_at_index" ON "audit_log" USING btree ("actor_login_id","demo_at");--> statement-breakpoint
CREATE INDEX "audit_log_customer_id_demo_at_index" ON "audit_log" USING btree ("customer_id","demo_at");--> statement-breakpoint
CREATE INDEX "audit_log_action_demo_at_index" ON "audit_log" USING btree ("action","demo_at");--> statement-breakpoint
CREATE INDEX "audit_log_branch_id_demo_at_index" ON "audit_log" USING btree ("branch_id","demo_at");