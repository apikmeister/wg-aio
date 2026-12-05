CREATE TYPE "public"."adjustment_category" AS ENUM('goodwill', 'correction', 'compensation', 'data_migration');--> statement-breakpoint
CREATE TYPE "public"."adjustment_status" AS ENUM('applied', 'pending', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."agreed_work_approval" AS ENUM('in_app', 'in_person', 'price_down');--> statement-breakpoint
CREATE TYPE "public"."agreed_work_status" AS ENUM('proposed', 'agreed', 'declined', 'superseded');--> statement-breakpoint
CREATE TYPE "public"."auth_token_kind" AS ENUM('staff_invite', 'password_reset', 'email_verify', 'site_hop');--> statement-breakpoint
CREATE TYPE "public"."bay_type" AS ENUM('wash', 'general', 'film');--> statement-breakpoint
CREATE TYPE "public"."booking_kind" AS ENUM('service', 'inspection_visit', 'quotation_work');--> statement-breakpoint
CREATE TYPE "public"."booking_source" AS ENUM('online', 'staff');--> statement-breakpoint
CREATE TYPE "public"."booking_status" AS ENUM('tentative', 'confirmed', 'checked_in', 'cancelled', 'no_show', 'released');--> statement-breakpoint
CREATE TYPE "public"."car_sale_status" AS ENUM('completed', 'partly_refunded', 'refunded');--> statement-breakpoint
CREATE TYPE "public"."checkout_purpose" AS ENUM('deposit', 'job_balance');--> statement-breakpoint
CREATE TYPE "public"."checkout_status" AS ENUM('open', 'succeeded', 'failed', 'expired');--> statement-breakpoint
CREATE TYPE "public"."closed_date_kind" AS ENUM('public_holiday', 'branch');--> statement-breakpoint
CREATE TYPE "public"."deposit_outcome" AS ENUM('kept', 'refunded', 'applied');--> statement-breakpoint
CREATE TYPE "public"."enquiry_status" AS ENUM('open', 'closed');--> statement-breakpoint
CREATE TYPE "public"."hold_status" AS ENUM('held', 'spent', 'released');--> statement-breakpoint
CREATE TYPE "public"."job_event_kind" AS ENUM('step', 'extend', 'assign', 'qc_pass', 'qc_send_back', 'problem', 'photo', 'agreed_work', 'payment');--> statement-breakpoint
CREATE TYPE "public"."job_step" AS ENUM('checked_in', 'in_progress', 'qc', 'ready', 'collected', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."language" AS ENUM('en', 'ms', 'zh-CN');--> statement-breakpoint
CREATE TYPE "public"."listing_status" AS ENUM('draft', 'available', 'reserved', 'sold');--> statement-breakpoint
CREATE TYPE "public"."lot_category" AS ENUM('job_payment', 'car_purchase', 'referral_referrer', 'referral_new', 'goodwill', 'correction', 'compensation', 'data_migration', 'voucher_cancelled', 'refund_return', 'merge_in');--> statement-breakpoint
CREATE TYPE "public"."lot_status" AS ENUM('pending', 'available', 'frozen', 'closed');--> statement-breakpoint
CREATE TYPE "public"."message_channel" AS ENUM('whatsapp', 'sms', 'email');--> statement-breakpoint
CREATE TYPE "public"."movement_category" AS ENUM('job_payment', 'car_purchase', 'referral_referrer', 'referral_new', 'detailing_checkout', 'car_purchase_discount', 'reward_redemption', 'scheduled_expiry', 'job_refund', 'car_sale_cancellation', 'goodwill', 'correction', 'compensation', 'data_migration', 'voucher_cancelled', 'refund_return', 'merge_out', 'merge_in', 'debt_repayment');--> statement-breakpoint
CREATE TYPE "public"."movement_type" AS ENUM('earn', 'spend', 'expire', 'clawback', 'adjust', 'return', 'merge', 'debt_repayment');--> statement-breakpoint
CREATE TYPE "public"."otp_purpose" AS ENUM('sign_in', 'change_phone');--> statement-breakpoint
CREATE TYPE "public"."payment_channel" AS ENUM('counter', 'online', 'showroom');--> statement-breakpoint
CREATE TYPE "public"."payment_kind" AS ENUM('deposit', 'balance', 'car_sale', 'refund');--> statement-breakpoint
CREATE TYPE "public"."payment_method" AS ENUM('duitnow_qr', 'debit_card', 'credit_card', 'fpx', 'card', 'bank_transfer', 'financing');--> statement-breakpoint
CREATE TYPE "public"."payment_status" AS ENUM('succeeded', 'voided');--> statement-breakpoint
CREATE TYPE "public"."photo_purpose" AS ENUM('job_before', 'job_after', 'job_progress', 'job_problem', 'quotation_request', 'listing');--> statement-breakpoint
CREATE TYPE "public"."quotation_request_status" AS ENUM('open', 'quoted', 'inspection_booked', 'closed');--> statement-breakpoint
CREATE TYPE "public"."quotation_status" AS ENUM('issued', 'accepted', 'declined', 'expired', 'replaced');--> statement-breakpoint
CREATE TYPE "public"."referral_channel" AS ENUM('link', 'code_at_signup', 'front_desk');--> statement-breakpoint
CREATE TYPE "public"."referral_status" AS ENUM('waiting_first_job', 'rewarded');--> statement-breakpoint
CREATE TYPE "public"."refund_request_status" AS ENUM('open', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."service_pricing" AS ENUM('size_class', 'quotation');--> statement-breakpoint
CREATE TYPE "public"."session_site" AS ENUM('club', 'admin');--> statement-breakpoint
CREATE TYPE "public"."site" AS ENUM('root', 'club', 'admin');--> statement-breakpoint
CREATE TYPE "public"."size_class" AS ENUM('S', 'M', 'L', 'XL');--> statement-breakpoint
CREATE TYPE "public"."staff_role" AS ENUM('owner', 'branch_manager', 'front_desk', 'detailer', 'sales');--> statement-breakpoint
CREATE TYPE "public"."terms_channel" AS ENUM('online', 'at_checkin');--> statement-breakpoint
CREATE TYPE "public"."theme" AS ENUM('light', 'dark');--> statement-breakpoint
CREATE TYPE "public"."tier" AS ENUM('silver', 'gold', 'platinum', 'black');--> statement-breakpoint
CREATE TYPE "public"."tier_change_reason" AS ENUM('qualifying_up', 'monthly_check', 'black_invite', 'merge');--> statement-breakpoint
CREATE TYPE "public"."transfer_status" AS ENUM('held', 'confirmed');--> statement-breakpoint
CREATE TYPE "public"."upload_status" AS ENUM('issued', 'clean', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."voucher_kind" AS ENUM('reward', 'welcome_ceramic');--> statement-breakpoint
CREATE TYPE "public"."voucher_status" AS ENUM('active', 'used', 'cancelled', 'expired');--> statement-breakpoint
CREATE TYPE "public"."walk_in_status" AS ENUM('waiting', 'assigned', 'left');--> statement-breakpoint
CREATE TABLE "bay" (
	"id" uuid PRIMARY KEY NOT NULL,
	"branch_id" uuid NOT NULL,
	"code" text NOT NULL,
	"type" "bay_type" NOT NULL,
	"active" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bay_branch_code" UNIQUE("branch_id","code")
);
--> statement-breakpoint
CREATE TABLE "branch" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" jsonb NOT NULL,
	"address" jsonb NOT NULL,
	"phone" text NOT NULL,
	"appointment_recommended" boolean NOT NULL,
	"does_film" boolean NOT NULL,
	"map_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "branch_code_unique" UNIQUE("code"),
	CONSTRAINT "branch_phone_e164" CHECK ("branch"."phone" ~ '^\+[1-9][0-9]{7,14}$')
);
--> statement-breakpoint
CREATE TABLE "branch_hours" (
	"branch_id" uuid NOT NULL,
	"weekday" smallint NOT NULL,
	"opens_at" time,
	"closes_at" time,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "branch_hours_branch_id_weekday_pk" PRIMARY KEY("branch_id","weekday"),
	CONSTRAINT "branch_hours_weekday" CHECK ("branch_hours"."weekday" BETWEEN 0 AND 6),
	CONSTRAINT "branch_hours_open_close" CHECK (("branch_hours"."opens_at" IS NULL AND "branch_hours"."closes_at" IS NULL) OR ("branch_hours"."opens_at" < "branch_hours"."closes_at"))
);
--> statement-breakpoint
CREATE TABLE "branch_service" (
	"branch_id" uuid NOT NULL,
	"service_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "branch_service_branch_id_service_id_pk" PRIMARY KEY("branch_id","service_id")
);
--> statement-breakpoint
CREATE TABLE "closed_date" (
	"id" uuid PRIMARY KEY NOT NULL,
	"branch_id" uuid,
	"date" date NOT NULL,
	"kind" "closed_date_kind" NOT NULL,
	"reason" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "closed_date_branch_date" UNIQUE NULLS NOT DISTINCT("branch_id","date"),
	CONSTRAINT "closed_date_branch_needs_branch" CHECK ("closed_date"."kind" <> 'branch' OR "closed_date"."branch_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "company" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"legal_name" text NOT NULL,
	"display_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "service" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" jsonb NOT NULL,
	"bay_type" "bay_type" NOT NULL,
	"pricing" "service_pricing" NOT NULL,
	"is_addon" boolean NOT NULL,
	"requires_any_of" uuid[],
	"family" text,
	"is_wash" boolean NOT NULL,
	"starts_care_reminder" boolean NOT NULL,
	"gives_warranty" boolean NOT NULL,
	"bookable_online" boolean NOT NULL,
	"sort" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "service_rate" (
	"service_id" uuid NOT NULL,
	"size_class" "size_class" NOT NULL,
	"price_sen" integer NOT NULL,
	"duration_min" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "service_rate_service_id_size_class_pk" PRIMARY KEY("service_id","size_class"),
	CONSTRAINT "service_rate_price" CHECK ("service_rate"."price_sen" >= 0),
	CONSTRAINT "service_rate_duration" CHECK ("service_rate"."duration_min" > 0)
);
--> statement-breakpoint
CREATE TABLE "customer" (
	"id" uuid PRIMARY KEY NOT NULL,
	"phone" text NOT NULL,
	"name" text NOT NULL,
	"message_language" "language" NOT NULL,
	"tier" "tier" NOT NULL,
	"black_invited_until" timestamp with time zone,
	"points_balance" integer DEFAULT 0 NOT NULL,
	"points_pending" integer DEFAULT 0 NOT NULL,
	"qualifying_points_12m" integer DEFAULT 0 NOT NULL,
	"referral_code" text NOT NULL,
	"referred_by_customer_id" uuid,
	"first_job_collected_at" timestamp with time zone,
	"merged_into_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_phone_unique" UNIQUE("phone"),
	CONSTRAINT "customer_referral_code" UNIQUE("referral_code"),
	CONSTRAINT "customer_id_phone" UNIQUE("id","phone"),
	CONSTRAINT "customer_phone_e164" CHECK ("customer"."phone" ~ '^\+[1-9][0-9]{7,14}$')
);
--> statement-breakpoint
CREATE TABLE "login" (
	"id" uuid PRIMARY KEY NOT NULL,
	"phone" text,
	"email" text,
	"email_verified_at" timestamp with time zone,
	"password_hash" text,
	"customer_id" uuid,
	"staff_role" "staff_role",
	"staff_branch_id" uuid,
	"staff_display_name" text,
	"staff_active" boolean DEFAULT false NOT NULL,
	"pin_hash" text,
	"pin_failed_count" smallint DEFAULT 0 NOT NULL,
	"pin_locked_until" timestamp with time zone,
	"ui_language" "language" NOT NULL,
	"theme" "theme" DEFAULT 'light' NOT NULL,
	"disabled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "login_phone" UNIQUE("phone"),
	CONSTRAINT "login_customer" UNIQUE("customer_id"),
	CONSTRAINT "login_phone_e164" CHECK ("login"."phone" ~ '^\+[1-9][0-9]{7,14}$'),
	CONSTRAINT "login_phone_or_email" CHECK (num_nonnulls("login"."phone", "login"."email") >= 1),
	CONSTRAINT "login_customer_has_phone" CHECK ("login"."customer_id" IS NULL OR "login"."phone" IS NOT NULL),
	CONSTRAINT "login_staff_branch" CHECK (CASE WHEN "login"."staff_role" IN ('branch_manager', 'front_desk', 'detailer') THEN "login"."staff_branch_id" IS NOT NULL
        ELSE "login"."staff_branch_id" IS NULL END)
);
--> statement-breakpoint
CREATE TABLE "care_reminder" (
	"vehicle_id" uuid PRIMARY KEY NOT NULL,
	"due_on" date NOT NULL,
	"last_sent_at" timestamp with time zone,
	"paused" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ownership_transfer" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"from_customer_id" uuid,
	"to_customer_id" uuid NOT NULL,
	"status" "transfer_status" NOT NULL,
	"car_sale_id" uuid,
	"confirmed_by_login_id" uuid,
	"confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vehicle" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_customer_id" uuid,
	"plate" text,
	"plate_normalised" text GENERATED ALWAYS AS (upper(regexp_replace("vehicle"."plate", '[^A-Za-z0-9]', '', 'g'))) STORED,
	"make" text,
	"model" text,
	"colour" text,
	"year" smallint,
	"size_class" "size_class" NOT NULL,
	"is_stock" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vehicle_stock_owner" CHECK ("vehicle"."is_stock" = ("vehicle"."owner_customer_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "warranty" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"job_id" uuid,
	"product" text NOT NULL,
	"coverage" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bay_claim" (
	"id" uuid PRIMARY KEY NOT NULL,
	"bay_id" uuid NOT NULL,
	"time_range" "tstzrange" NOT NULL,
	"booking_id" uuid,
	"job_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bay_claim_booking" UNIQUE("booking_id"),
	CONSTRAINT "bay_claim_job" UNIQUE("job_id"),
	CONSTRAINT "bay_claim_one_owner" CHECK (num_nonnulls("bay_claim"."booking_id", "bay_claim"."job_id") = 1),
	CONSTRAINT "bay_claim_time_range" CHECK (NOT isempty("bay_claim"."time_range") AND NOT lower_inf("bay_claim"."time_range") AND NOT upper_inf("bay_claim"."time_range"))
);
--> statement-breakpoint
CREATE TABLE "booking" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"branch_id" uuid NOT NULL,
	"bay_id" uuid NOT NULL,
	"time_range" "tstzrange" NOT NULL,
	"customer_id" uuid NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"kind" "booking_kind" NOT NULL,
	"status" "booking_status" NOT NULL,
	"hold_expires_at" timestamp with time zone,
	"size_class" "size_class" NOT NULL,
	"terms_version_id" uuid,
	"quotation_id" uuid,
	"deposit_required_sen" integer NOT NULL,
	"deposit_outcome" "deposit_outcome",
	"source" "booking_source" NOT NULL,
	"created_by_login_id" uuid NOT NULL,
	"qr_token_hash" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_code_unique" UNIQUE("code"),
	CONSTRAINT "booking_qr_token_hash" UNIQUE("qr_token_hash"),
	CONSTRAINT "booking_time_range" CHECK (NOT isempty("booking"."time_range") AND NOT lower_inf("booking"."time_range") AND NOT upper_inf("booking"."time_range")),
	CONSTRAINT "booking_deposit" CHECK ("booking"."deposit_required_sen" >= 0),
	CONSTRAINT "booking_tentative_hold" CHECK ("booking"."status" <> 'tentative' OR "booking"."hold_expires_at" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "booking_line" (
	"id" uuid PRIMARY KEY NOT NULL,
	"booking_id" uuid NOT NULL,
	"seq" smallint NOT NULL,
	"service_id" uuid,
	"quotation_line_id" uuid,
	"price_sen" integer NOT NULL,
	"duration_min" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_line_booking_seq" UNIQUE("booking_id","seq"),
	CONSTRAINT "booking_line_price" CHECK ("booking_line"."price_sen" >= 0),
	CONSTRAINT "booking_line_duration" CHECK ("booking_line"."duration_min" > 0)
);
--> statement-breakpoint
CREATE TABLE "booking_terms_version" (
	"id" uuid PRIMARY KEY NOT NULL,
	"version" integer NOT NULL,
	"body" jsonb NOT NULL,
	"cutoff_hours" integer DEFAULT 24 NOT NULL,
	"deposit_rule" jsonb NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_terms_version_version_unique" UNIQUE("version")
);
--> statement-breakpoint
CREATE TABLE "quotation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"request_id" uuid NOT NULL,
	"revision" smallint NOT NULL,
	"replaces_quotation_id" uuid,
	"issued_by_login_id" uuid NOT NULL,
	"total_sen" integer NOT NULL,
	"days_needed" smallint NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"status" "quotation_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotation_request_revision" UNIQUE("request_id","revision"),
	CONSTRAINT "quotation_total" CHECK ("quotation"."total_sen" >= 0),
	CONSTRAINT "quotation_days" CHECK ("quotation"."days_needed" > 0)
);
--> statement-breakpoint
CREATE TABLE "quotation_line" (
	"id" uuid PRIMARY KEY NOT NULL,
	"quotation_id" uuid NOT NULL,
	"description" jsonb NOT NULL,
	"service_id" uuid,
	"price_sen" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quotation_line_price" CHECK ("quotation_line"."price_sen" >= 0)
);
--> statement-breakpoint
CREATE TABLE "quotation_request" (
	"id" uuid PRIMARY KEY NOT NULL,
	"branch_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"coverage" text NOT NULL,
	"status" "quotation_request_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "terms_acceptance" (
	"customer_id" uuid NOT NULL,
	"terms_version_id" uuid NOT NULL,
	"accepted_at" timestamp with time zone NOT NULL,
	"channel" "terms_channel" NOT NULL,
	"recorded_by_login_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "terms_acceptance_customer_id_terms_version_id_pk" PRIMARY KEY("customer_id","terms_version_id")
);
--> statement-breakpoint
CREATE TABLE "walk_in_entry" (
	"id" uuid PRIMARY KEY NOT NULL,
	"branch_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"service_ids" uuid[] NOT NULL,
	"position" integer NOT NULL,
	"status" "walk_in_status" NOT NULL,
	"estimated_start" timestamp with time zone,
	"job_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agreed_work" (
	"id" uuid PRIMARY KEY NOT NULL,
	"job_id" uuid NOT NULL,
	"version" smallint NOT NULL,
	"status" "agreed_work_status" NOT NULL,
	"total_sen" integer NOT NULL,
	"approval" "agreed_work_approval",
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agreed_work_job_version" UNIQUE("job_id","version"),
	CONSTRAINT "agreed_work_total" CHECK ("agreed_work"."total_sen" >= 0)
);
--> statement-breakpoint
CREATE TABLE "agreed_work_line" (
	"id" uuid PRIMARY KEY NOT NULL,
	"agreed_work_id" uuid NOT NULL,
	"service_id" uuid,
	"quotation_line_id" uuid,
	"custom_description" text,
	"price_sen" integer NOT NULL,
	"duration_min" integer NOT NULL,
	"tier_discountable" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agreed_work_line_price" CHECK ("agreed_work_line"."price_sen" >= 0),
	CONSTRAINT "agreed_work_line_duration" CHECK ("agreed_work_line"."duration_min" >= 0),
	CONSTRAINT "agreed_work_line_discountable" CHECK (NOT "agreed_work_line"."tier_discountable" OR "agreed_work_line"."service_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "job" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"branch_id" uuid NOT NULL,
	"bay_id" uuid NOT NULL,
	"booking_id" uuid,
	"customer_id" uuid NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"step" "job_step" NOT NULL,
	"size_class" "size_class" NOT NULL,
	"mileage_km" integer NOT NULL,
	"damage_notes" text,
	"assigned_detailer_id" uuid,
	"occupied_range" "tstzrange" NOT NULL,
	"collected_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_code_unique" UNIQUE("code"),
	CONSTRAINT "job_booking" UNIQUE("booking_id"),
	CONSTRAINT "job_occupied_range" CHECK (NOT isempty("job"."occupied_range") AND NOT lower_inf("job"."occupied_range") AND NOT upper_inf("job"."occupied_range")),
	CONSTRAINT "job_mileage" CHECK ("job"."mileage_km" >= 0)
);
--> statement-breakpoint
CREATE TABLE "job_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"job_id" uuid NOT NULL,
	"kind" "job_event_kind" NOT NULL,
	"by_login_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"data" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "photo" (
	"id" uuid PRIMARY KEY NOT NULL,
	"purpose" "photo_purpose" NOT NULL,
	"owner_id" uuid NOT NULL,
	"object_key" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"uploaded_by_login_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "photo_object_key" UNIQUE("object_key")
);
--> statement-breakpoint
CREATE TABLE "upload" (
	"id" uuid PRIMARY KEY NOT NULL,
	"purpose" "photo_purpose" NOT NULL,
	"owner_id" uuid NOT NULL,
	"max_bytes" integer NOT NULL,
	"status" "upload_status" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "upload_max_bytes" CHECK ("upload"."max_bytes" > 0)
);
--> statement-breakpoint
CREATE TABLE "daily_rollup" (
	"day" date NOT NULL,
	"branch_id" uuid,
	"company_id" uuid NOT NULL,
	"metric" text NOT NULL,
	"value" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_rollup_key" UNIQUE NULLS NOT DISTINCT("day","branch_id","company_id","metric")
);
--> statement-breakpoint
CREATE TABLE "dev_inbox_message" (
	"id" uuid PRIMARY KEY NOT NULL,
	"channel" "message_channel" NOT NULL,
	"to_customer_id" uuid,
	"to_login_id" uuid,
	"to_address" text NOT NULL,
	"language" "language" NOT NULL,
	"event" text NOT NULL,
	"body" text NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification" (
	"id" uuid PRIMARY KEY NOT NULL,
	"customer_id" uuid NOT NULL,
	"event" text NOT NULL,
	"params" jsonb NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "setting" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_by_login_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "car_sale" (
	"id" uuid PRIMARY KEY NOT NULL,
	"listing_id" uuid NOT NULL,
	"buyer_customer_id" uuid NOT NULL,
	"price_sen" integer NOT NULL,
	"points_discount" integer NOT NULL,
	"voucher_id" uuid,
	"net_sen" integer NOT NULL,
	"points_earned" integer NOT NULL,
	"sold_by_login_id" uuid NOT NULL,
	"sold_at" timestamp with time zone NOT NULL,
	"status" "car_sale_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "car_sale_listing" UNIQUE("listing_id"),
	CONSTRAINT "car_sale_price" CHECK ("car_sale"."price_sen" >= 0),
	CONSTRAINT "car_sale_net" CHECK ("car_sale"."net_sen" >= 0),
	CONSTRAINT "car_sale_points_earned" CHECK ("car_sale"."points_earned" >= 0),
	CONSTRAINT "car_sale_points_discount" CHECK ("car_sale"."points_discount" = 0 OR ("car_sale"."points_discount" >= 100 AND "car_sale"."points_discount" % 20 = 0))
);
--> statement-breakpoint
CREATE TABLE "enquiry" (
	"id" uuid PRIMARY KEY NOT NULL,
	"listing_id" uuid NOT NULL,
	"name" text NOT NULL,
	"phone" text NOT NULL,
	"wants_test_drive" boolean NOT NULL,
	"customer_id" uuid,
	"status" "enquiry_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "enquiry_phone_e164" CHECK ("enquiry"."phone" ~ '^\+[1-9][0-9]{7,14}$')
);
--> statement-breakpoint
CREATE TABLE "listing" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vehicle_id" uuid NOT NULL,
	"price_sen" integer NOT NULL,
	"description" jsonb NOT NULL,
	"body" text NOT NULL,
	"transmission" text NOT NULL,
	"mileage_km" integer NOT NULL,
	"status" "listing_status" NOT NULL,
	"published" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listing_vehicle" UNIQUE("vehicle_id"),
	CONSTRAINT "listing_price" CHECK ("listing"."price_sen" >= 0),
	CONSTRAINT "listing_mileage" CHECK ("listing"."mileage_km" >= 0)
);
--> statement-breakpoint
CREATE TABLE "online_checkout" (
	"id" uuid PRIMARY KEY NOT NULL,
	"purpose" "checkout_purpose" NOT NULL,
	"booking_id" uuid,
	"job_id" uuid,
	"amount_sen" integer NOT NULL,
	"points_hold_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"status" "checkout_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "online_checkout_amount" CHECK ("online_checkout"."amount_sen" > 0),
	CONSTRAINT "online_checkout_owner" CHECK (CASE "online_checkout"."purpose" WHEN 'deposit' THEN "online_checkout"."booking_id" IS NOT NULL AND "online_checkout"."job_id" IS NULL
        ELSE "online_checkout"."job_id" IS NOT NULL AND "online_checkout"."booking_id" IS NULL END)
);
--> statement-breakpoint
CREATE TABLE "payment" (
	"id" uuid PRIMARY KEY NOT NULL,
	"booking_id" uuid,
	"job_id" uuid,
	"car_sale_id" uuid,
	"company_id" uuid NOT NULL,
	"branch_id" uuid,
	"kind" "payment_kind" NOT NULL,
	"channel" "payment_channel" NOT NULL,
	"method" "payment_method" NOT NULL,
	"amount_sen" integer NOT NULL,
	"refunds_payment_id" uuid,
	"reference" text,
	"status" "payment_status" NOT NULL,
	"void_by_login_id" uuid,
	"void_approver_login_id" uuid,
	"void_reason" text,
	"replaces_payment_id" uuid,
	"recorded_by_login_id" uuid,
	"paid_at" timestamp with time zone NOT NULL,
	"source_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_source_key" UNIQUE("source_key"),
	CONSTRAINT "payment_one_owner" CHECK (num_nonnulls("payment"."booking_id", "payment"."job_id", "payment"."car_sale_id") = 1),
	CONSTRAINT "payment_amount" CHECK ("payment"."amount_sen" > 0),
	CONSTRAINT "payment_channel_method" CHECK (("payment"."channel" = 'counter' AND "payment"."method" IN ('duitnow_qr', 'debit_card', 'credit_card'))
        OR ("payment"."channel" = 'online' AND "payment"."method" IN ('duitnow_qr', 'fpx', 'card'))
        OR ("payment"."channel" = 'showroom' AND "payment"."method" IN ('bank_transfer', 'financing', 'card'))),
	CONSTRAINT "payment_car_sale_showroom" CHECK (("payment"."car_sale_id" IS NOT NULL) = ("payment"."channel" = 'showroom') AND ("payment"."car_sale_id" IS NULL OR "payment"."branch_id" IS NULL)),
	CONSTRAINT "payment_kind_owner" CHECK (("payment"."kind" <> 'deposit' OR "payment"."booking_id" IS NOT NULL)
        AND ("payment"."kind" <> 'balance' OR "payment"."job_id" IS NOT NULL)
        AND ("payment"."kind" <> 'car_sale' OR "payment"."car_sale_id" IS NOT NULL)
        AND ("payment"."kind" = 'refund') = ("payment"."refunds_payment_id" IS NOT NULL)),
	CONSTRAINT "payment_void" CHECK (("payment"."status" = 'voided') = ("payment"."void_by_login_id" IS NOT NULL AND "payment"."void_approver_login_id" IS NOT NULL AND "payment"."void_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "refund_request" (
	"id" uuid PRIMARY KEY NOT NULL,
	"job_id" uuid,
	"car_sale_id" uuid,
	"amount_sen" integer NOT NULL,
	"is_full" boolean NOT NULL,
	"reason" text NOT NULL,
	"raised_by_login_id" uuid NOT NULL,
	"status" "refund_request_status" NOT NULL,
	"decided_by_login_id" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refund_request_one_owner" CHECK (num_nonnulls("refund_request"."job_id", "refund_request"."car_sale_id") = 1),
	CONSTRAINT "refund_request_amount" CHECK ("refund_request"."amount_sen" > 0)
);
--> statement-breakpoint
CREATE TABLE "adjustment_request" (
	"id" uuid PRIMARY KEY NOT NULL,
	"customer_id" uuid NOT NULL,
	"points" integer NOT NULL,
	"category" "adjustment_category" NOT NULL,
	"qualifying" boolean NOT NULL,
	"reason" text NOT NULL,
	"requested_by_login_id" uuid NOT NULL,
	"status" "adjustment_status" NOT NULL,
	"decided_by_login_id" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "adjustment_request_points" CHECK ("adjustment_request"."points" <> 0)
);
--> statement-breakpoint
CREATE TABLE "points_hold" (
	"id" uuid PRIMARY KEY NOT NULL,
	"customer_id" uuid NOT NULL,
	"points" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"status" "hold_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "points_hold_steps" CHECK ("points_hold"."points" >= 100 AND "points_hold"."points" % 20 = 0)
);
--> statement-breakpoint
CREATE TABLE "points_hold_lot" (
	"hold_id" uuid NOT NULL,
	"lot_id" uuid NOT NULL,
	"points" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "points_hold_lot_hold_id_lot_id_pk" PRIMARY KEY("hold_id","lot_id"),
	CONSTRAINT "points_hold_lot_points" CHECK ("points_hold_lot"."points" > 0)
);
--> statement-breakpoint
CREATE TABLE "points_lot" (
	"id" uuid PRIMARY KEY NOT NULL,
	"customer_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"category" "lot_category" NOT NULL,
	"amount" integer NOT NULL,
	"remaining" integer NOT NULL,
	"earned_at" timestamp with time zone NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"qualifying" boolean NOT NULL,
	"status" "lot_status" NOT NULL,
	"job_id" uuid,
	"car_sale_id" uuid,
	"referral_id" uuid,
	"voucher_id" uuid,
	"origin_lot_id" uuid,
	"source_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "points_lot_source_key" UNIQUE("source_key"),
	CONSTRAINT "points_lot_amount" CHECK ("points_lot"."amount" > 0),
	CONSTRAINT "points_lot_remaining" CHECK ("points_lot"."remaining" BETWEEN 0 AND "points_lot"."amount")
);
--> statement-breakpoint
CREATE TABLE "points_movement" (
	"id" uuid PRIMARY KEY NOT NULL,
	"customer_id" uuid NOT NULL,
	"type" "movement_type" NOT NULL,
	"category" "movement_category" NOT NULL,
	"points" integer NOT NULL,
	"balance_after" integer NOT NULL,
	"company_id" uuid NOT NULL,
	"branch_id" uuid,
	"actor_login_id" uuid,
	"approver_login_id" uuid,
	"reason" text,
	"linked_type" text,
	"linked_id" uuid,
	"ip_hash" text,
	"device" text,
	"at" timestamp with time zone NOT NULL,
	"source_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "points_movement_source_key" UNIQUE("source_key"),
	CONSTRAINT "points_movement_points" CHECK ("points_movement"."points" <> 0)
);
--> statement-breakpoint
CREATE TABLE "points_movement_lot" (
	"movement_id" uuid NOT NULL,
	"lot_id" uuid NOT NULL,
	"points" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "points_movement_lot_movement_id_lot_id_pk" PRIMARY KEY("movement_id","lot_id")
);
--> statement-breakpoint
CREATE TABLE "referral" (
	"id" uuid PRIMARY KEY NOT NULL,
	"referrer_customer_id" uuid NOT NULL,
	"new_customer_id" uuid NOT NULL,
	"captured_via" "referral_channel" NOT NULL,
	"status" "referral_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referral_new_customer" UNIQUE("new_customer_id"),
	CONSTRAINT "referral_not_self" CHECK ("referral"."referrer_customer_id" <> "referral"."new_customer_id")
);
--> statement-breakpoint
CREATE TABLE "reward" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"name" jsonb NOT NULL,
	"description" jsonb NOT NULL,
	"points_cost" integer NOT NULL,
	"voucher_value_sen" integer,
	"service_id" uuid,
	"active" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reward_points_cost" CHECK ("reward"."points_cost" > 0),
	CONSTRAINT "reward_value_or_service" CHECK (num_nonnulls("reward"."voucher_value_sen", "reward"."service_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "tier_change" (
	"id" uuid PRIMARY KEY NOT NULL,
	"customer_id" uuid NOT NULL,
	"from_tier" "tier" NOT NULL,
	"to_tier" "tier" NOT NULL,
	"reason" "tier_change_reason" NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voucher" (
	"id" uuid PRIMARY KEY NOT NULL,
	"customer_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"reward_id" uuid,
	"kind" "voucher_kind" NOT NULL,
	"covers" jsonb NOT NULL,
	"points_spent" integer NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"status" "voucher_status" NOT NULL,
	"used_on_job_id" uuid,
	"used_on_car_sale_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "voucher_token_hash" UNIQUE("token_hash"),
	CONSTRAINT "voucher_used_on_job" UNIQUE("used_on_job_id"),
	CONSTRAINT "voucher_points_spent" CHECK ("voucher"."points_spent" >= 0),
	CONSTRAINT "voucher_kind" CHECK (CASE "voucher"."kind" WHEN 'welcome_ceramic' THEN "voucher"."reward_id" IS NULL AND "voucher"."points_spent" = 0
        ELSE "voucher"."reward_id" IS NOT NULL END),
	CONSTRAINT "voucher_used_on" CHECK (num_nonnulls("voucher"."used_on_job_id", "voucher"."used_on_car_sale_id") = CASE WHEN "voucher"."status" = 'used' THEN 1 ELSE 0 END)
);
--> statement-breakpoint
CREATE TABLE "access_token" (
	"token_hash" "bytea" PRIMARY KEY NOT NULL,
	"site" "site" NOT NULL,
	"access_code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_token" (
	"token_hash" "bytea" PRIMARY KEY NOT NULL,
	"kind" "auth_token_kind" NOT NULL,
	"login_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "otp_code" (
	"id" uuid PRIMARY KEY NOT NULL,
	"phone" text NOT NULL,
	"purpose" "otp_purpose" NOT NULL,
	"code_hash" "bytea" NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "otp_code_phone_e164" CHECK ("otp_code"."phone" ~ '^\+[1-9][0-9]{7,14}$'),
	CONSTRAINT "otp_code_attempts" CHECK ("otp_code"."attempts" BETWEEN 0 AND 3)
);
--> statement-breakpoint
CREATE TABLE "rate_limit" (
	"bucket" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rate_limit_bucket_window_start_pk" PRIMARY KEY("bucket","window_start")
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" uuid PRIMARY KEY NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"login_id" uuid NOT NULL,
	"site" "session_site" NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"reauth_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"ip_hash" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_token_hash" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "demo_state" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "demo_state" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "bay" ADD CONSTRAINT "bay_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch" ADD CONSTRAINT "branch_company_id_company_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_hours" ADD CONSTRAINT "branch_hours_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_service" ADD CONSTRAINT "branch_service_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_service" ADD CONSTRAINT "branch_service_service_id_service_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."service"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "closed_date" ADD CONSTRAINT "closed_date_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_rate" ADD CONSTRAINT "service_rate_service_id_service_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."service"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_referred_by_customer_id_customer_id_fk" FOREIGN KEY ("referred_by_customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer" ADD CONSTRAINT "customer_merged_into_id_customer_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "login" ADD CONSTRAINT "login_staff_branch_id_branch_id_fk" FOREIGN KEY ("staff_branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "login" ADD CONSTRAINT "login_customer_phone_fk" FOREIGN KEY ("customer_id","phone") REFERENCES "public"."customer"("id","phone") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "care_reminder" ADD CONSTRAINT "care_reminder_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_transfer" ADD CONSTRAINT "ownership_transfer_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_transfer" ADD CONSTRAINT "ownership_transfer_from_customer_id_customer_id_fk" FOREIGN KEY ("from_customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_transfer" ADD CONSTRAINT "ownership_transfer_to_customer_id_customer_id_fk" FOREIGN KEY ("to_customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ownership_transfer" ADD CONSTRAINT "ownership_transfer_car_sale_id_car_sale_id_fk" FOREIGN KEY ("car_sale_id") REFERENCES "public"."car_sale"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vehicle" ADD CONSTRAINT "vehicle_owner_customer_id_customer_id_fk" FOREIGN KEY ("owner_customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warranty" ADD CONSTRAINT "warranty_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warranty" ADD CONSTRAINT "warranty_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bay_claim" ADD CONSTRAINT "bay_claim_bay_id_bay_id_fk" FOREIGN KEY ("bay_id") REFERENCES "public"."bay"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bay_claim" ADD CONSTRAINT "bay_claim_booking_id_booking_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."booking"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bay_claim" ADD CONSTRAINT "bay_claim_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_bay_id_bay_id_fk" FOREIGN KEY ("bay_id") REFERENCES "public"."bay"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_terms_version_id_booking_terms_version_id_fk" FOREIGN KEY ("terms_version_id") REFERENCES "public"."booking_terms_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_quotation_id_quotation_id_fk" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_line" ADD CONSTRAINT "booking_line_booking_id_booking_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."booking"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_line" ADD CONSTRAINT "booking_line_service_id_service_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."service"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_line" ADD CONSTRAINT "booking_line_quotation_line_id_quotation_line_id_fk" FOREIGN KEY ("quotation_line_id") REFERENCES "public"."quotation_line"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation" ADD CONSTRAINT "quotation_request_id_quotation_request_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."quotation_request"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation" ADD CONSTRAINT "quotation_replaces_quotation_id_quotation_id_fk" FOREIGN KEY ("replaces_quotation_id") REFERENCES "public"."quotation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_line" ADD CONSTRAINT "quotation_line_quotation_id_quotation_id_fk" FOREIGN KEY ("quotation_id") REFERENCES "public"."quotation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_request" ADD CONSTRAINT "quotation_request_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_request" ADD CONSTRAINT "quotation_request_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotation_request" ADD CONSTRAINT "quotation_request_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terms_acceptance" ADD CONSTRAINT "terms_acceptance_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "terms_acceptance" ADD CONSTRAINT "terms_acceptance_terms_version_id_booking_terms_version_id_fk" FOREIGN KEY ("terms_version_id") REFERENCES "public"."booking_terms_version"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "walk_in_entry" ADD CONSTRAINT "walk_in_entry_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "walk_in_entry" ADD CONSTRAINT "walk_in_entry_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "walk_in_entry" ADD CONSTRAINT "walk_in_entry_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "walk_in_entry" ADD CONSTRAINT "walk_in_entry_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreed_work" ADD CONSTRAINT "agreed_work_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agreed_work_line" ADD CONSTRAINT "agreed_work_line_agreed_work_id_agreed_work_id_fk" FOREIGN KEY ("agreed_work_id") REFERENCES "public"."agreed_work"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job" ADD CONSTRAINT "job_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job" ADD CONSTRAINT "job_bay_id_bay_id_fk" FOREIGN KEY ("bay_id") REFERENCES "public"."bay"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job" ADD CONSTRAINT "job_booking_id_booking_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."booking"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job" ADD CONSTRAINT "job_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job" ADD CONSTRAINT "job_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job" ADD CONSTRAINT "job_assigned_detailer_id_login_id_fk" FOREIGN KEY ("assigned_detailer_id") REFERENCES "public"."login"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_event" ADD CONSTRAINT "job_event_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "car_sale" ADD CONSTRAINT "car_sale_listing_id_listing_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listing"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "car_sale" ADD CONSTRAINT "car_sale_buyer_customer_id_customer_id_fk" FOREIGN KEY ("buyer_customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enquiry" ADD CONSTRAINT "enquiry_listing_id_listing_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listing"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing" ADD CONSTRAINT "listing_vehicle_id_vehicle_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicle"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_checkout" ADD CONSTRAINT "online_checkout_points_hold_id_points_hold_id_fk" FOREIGN KEY ("points_hold_id") REFERENCES "public"."points_hold"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_booking_id_booking_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."booking"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_car_sale_id_car_sale_id_fk" FOREIGN KEY ("car_sale_id") REFERENCES "public"."car_sale"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_company_id_company_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_branch_id_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_refunds_payment_id_payment_id_fk" FOREIGN KEY ("refunds_payment_id") REFERENCES "public"."payment"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_replaces_payment_id_payment_id_fk" FOREIGN KEY ("replaces_payment_id") REFERENCES "public"."payment"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_request" ADD CONSTRAINT "refund_request_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refund_request" ADD CONSTRAINT "refund_request_car_sale_id_car_sale_id_fk" FOREIGN KEY ("car_sale_id") REFERENCES "public"."car_sale"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "adjustment_request" ADD CONSTRAINT "adjustment_request_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_hold" ADD CONSTRAINT "points_hold_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_hold_lot" ADD CONSTRAINT "points_hold_lot_hold_id_points_hold_id_fk" FOREIGN KEY ("hold_id") REFERENCES "public"."points_hold"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_hold_lot" ADD CONSTRAINT "points_hold_lot_lot_id_points_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."points_lot"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_lot" ADD CONSTRAINT "points_lot_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_lot" ADD CONSTRAINT "points_lot_company_id_company_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_lot" ADD CONSTRAINT "points_lot_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_lot" ADD CONSTRAINT "points_lot_car_sale_id_car_sale_id_fk" FOREIGN KEY ("car_sale_id") REFERENCES "public"."car_sale"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_lot" ADD CONSTRAINT "points_lot_referral_id_referral_id_fk" FOREIGN KEY ("referral_id") REFERENCES "public"."referral"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_lot" ADD CONSTRAINT "points_lot_voucher_id_voucher_id_fk" FOREIGN KEY ("voucher_id") REFERENCES "public"."voucher"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_lot" ADD CONSTRAINT "points_lot_origin_lot_id_points_lot_id_fk" FOREIGN KEY ("origin_lot_id") REFERENCES "public"."points_lot"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_movement" ADD CONSTRAINT "points_movement_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_movement" ADD CONSTRAINT "points_movement_company_id_company_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_movement_lot" ADD CONSTRAINT "points_movement_lot_movement_id_points_movement_id_fk" FOREIGN KEY ("movement_id") REFERENCES "public"."points_movement"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "points_movement_lot" ADD CONSTRAINT "points_movement_lot_lot_id_points_lot_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."points_lot"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral" ADD CONSTRAINT "referral_referrer_customer_id_customer_id_fk" FOREIGN KEY ("referrer_customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral" ADD CONSTRAINT "referral_new_customer_id_customer_id_fk" FOREIGN KEY ("new_customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward" ADD CONSTRAINT "reward_company_id_company_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reward" ADD CONSTRAINT "reward_service_id_service_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."service"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tier_change" ADD CONSTRAINT "tier_change_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voucher" ADD CONSTRAINT "voucher_customer_id_customer_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voucher" ADD CONSTRAINT "voucher_reward_id_reward_id_fk" FOREIGN KEY ("reward_id") REFERENCES "public"."reward"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_token" ADD CONSTRAINT "auth_token_login_id_login_id_fk" FOREIGN KEY ("login_id") REFERENCES "public"."login"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_login_id_login_id_fk" FOREIGN KEY ("login_id") REFERENCES "public"."login"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "branch_company_id_index" ON "branch" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "branch_service_service_id_index" ON "branch_service" USING btree ("service_id");--> statement-breakpoint
CREATE INDEX "closed_date_date_index" ON "closed_date" USING btree ("date");--> statement-breakpoint
CREATE INDEX "customer_name_trgm" ON "customer" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "customer_tier_index" ON "customer" USING btree ("tier");--> statement-breakpoint
CREATE INDEX "customer_referred_by_customer_id_index" ON "customer" USING btree ("referred_by_customer_id");--> statement-breakpoint
CREATE INDEX "customer_merged_into_id_index" ON "customer" USING btree ("merged_into_id");--> statement-breakpoint
CREATE INDEX "login_staff_role_index" ON "login" USING btree ("staff_role");--> statement-breakpoint
CREATE INDEX "login_staff_branch_id_index" ON "login" USING btree ("staff_branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "login_email_lower" ON "login" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "care_reminder_due_on_index" ON "care_reminder" USING btree ("due_on");--> statement-breakpoint
CREATE INDEX "ownership_transfer_vehicle_id_index" ON "ownership_transfer" USING btree ("vehicle_id");--> statement-breakpoint
CREATE INDEX "ownership_transfer_from_customer_id_index" ON "ownership_transfer" USING btree ("from_customer_id");--> statement-breakpoint
CREATE INDEX "ownership_transfer_to_customer_id_index" ON "ownership_transfer" USING btree ("to_customer_id");--> statement-breakpoint
CREATE INDEX "ownership_transfer_status_index" ON "ownership_transfer" USING btree ("status");--> statement-breakpoint
CREATE INDEX "ownership_transfer_car_sale_id_index" ON "ownership_transfer" USING btree ("car_sale_id");--> statement-breakpoint
CREATE INDEX "vehicle_owner_customer_id_index" ON "vehicle" USING btree ("owner_customer_id");--> statement-breakpoint
CREATE INDEX "vehicle_plate_normalised_index" ON "vehicle" USING btree ("plate_normalised");--> statement-breakpoint
CREATE INDEX "warranty_vehicle_id_index" ON "warranty" USING btree ("vehicle_id");--> statement-breakpoint
CREATE INDEX "warranty_job_id_index" ON "warranty" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "booking_board" ON "booking" USING btree ("branch_id","status",lower("time_range"));--> statement-breakpoint
CREATE INDEX "booking_hold_expires_at_index" ON "booking" USING btree ("hold_expires_at") WHERE "booking"."status" = 'tentative';--> statement-breakpoint
CREATE INDEX "booking_time_range_index" ON "booking" USING gist ("time_range");--> statement-breakpoint
CREATE INDEX "booking_status_index" ON "booking" USING btree ("status");--> statement-breakpoint
CREATE INDEX "booking_bay_id_index" ON "booking" USING btree ("bay_id");--> statement-breakpoint
CREATE INDEX "booking_customer_id_index" ON "booking" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "booking_vehicle_id_index" ON "booking" USING btree ("vehicle_id");--> statement-breakpoint
CREATE INDEX "booking_terms_version_id_index" ON "booking" USING btree ("terms_version_id");--> statement-breakpoint
CREATE INDEX "booking_quotation_id_index" ON "booking" USING btree ("quotation_id");--> statement-breakpoint
CREATE INDEX "booking_line_service_id_index" ON "booking_line" USING btree ("service_id");--> statement-breakpoint
CREATE INDEX "booking_line_quotation_line_id_index" ON "booking_line" USING btree ("quotation_line_id");--> statement-breakpoint
CREATE INDEX "booking_terms_version_published_at_index" ON "booking_terms_version" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "quotation_replaces_quotation_id_index" ON "quotation" USING btree ("replaces_quotation_id");--> statement-breakpoint
CREATE INDEX "quotation_expires_at_index" ON "quotation" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "quotation_status_index" ON "quotation" USING btree ("status");--> statement-breakpoint
CREATE INDEX "quotation_line_quotation_id_index" ON "quotation_line" USING btree ("quotation_id");--> statement-breakpoint
CREATE INDEX "quotation_request_branch_id_index" ON "quotation_request" USING btree ("branch_id");--> statement-breakpoint
CREATE INDEX "quotation_request_customer_id_index" ON "quotation_request" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "quotation_request_vehicle_id_index" ON "quotation_request" USING btree ("vehicle_id");--> statement-breakpoint
CREATE INDEX "quotation_request_status_index" ON "quotation_request" USING btree ("status");--> statement-breakpoint
CREATE INDEX "terms_acceptance_terms_version_id_index" ON "terms_acceptance" USING btree ("terms_version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "walk_in_waiting_position" ON "walk_in_entry" USING btree ("branch_id","position") WHERE "walk_in_entry"."status" = 'waiting';--> statement-breakpoint
CREATE INDEX "walk_in_entry_branch_id_status_index" ON "walk_in_entry" USING btree ("branch_id","status");--> statement-breakpoint
CREATE INDEX "walk_in_entry_status_index" ON "walk_in_entry" USING btree ("status");--> statement-breakpoint
CREATE INDEX "walk_in_entry_customer_id_index" ON "walk_in_entry" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "walk_in_entry_vehicle_id_index" ON "walk_in_entry" USING btree ("vehicle_id");--> statement-breakpoint
CREATE INDEX "walk_in_entry_job_id_index" ON "walk_in_entry" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "agreed_work_line_agreed_work_id_index" ON "agreed_work_line" USING btree ("agreed_work_id");--> statement-breakpoint
CREATE INDEX "job_branch_id_step_index" ON "job" USING btree ("branch_id","step");--> statement-breakpoint
CREATE INDEX "job_assigned_detailer_id_step_index" ON "job" USING btree ("assigned_detailer_id","step");--> statement-breakpoint
CREATE INDEX "job_customer_id_collected_at_index" ON "job" USING btree ("customer_id","collected_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "job_step_index" ON "job" USING btree ("step");--> statement-breakpoint
CREATE INDEX "job_collected_at_index" ON "job" USING btree ("collected_at");--> statement-breakpoint
CREATE INDEX "job_bay_id_index" ON "job" USING btree ("bay_id");--> statement-breakpoint
CREATE INDEX "job_vehicle_id_index" ON "job" USING btree ("vehicle_id");--> statement-breakpoint
CREATE INDEX "job_occupied_range_index" ON "job" USING gist ("occupied_range");--> statement-breakpoint
CREATE INDEX "job_event_job_id_at_index" ON "job_event" USING btree ("job_id","at");--> statement-breakpoint
CREATE INDEX "photo_owner_id_index" ON "photo" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "upload_owner_id_index" ON "upload" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "dev_inbox_message_sent_at_index" ON "dev_inbox_message" USING btree ("sent_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "dev_inbox_message_to_customer_id_sent_at_index" ON "dev_inbox_message" USING btree ("to_customer_id","sent_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "notification_customer_id_index" ON "notification" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "car_sale_buyer_customer_id_index" ON "car_sale" USING btree ("buyer_customer_id");--> statement-breakpoint
CREATE INDEX "car_sale_sold_by_login_id_sold_at_index" ON "car_sale" USING btree ("sold_by_login_id","sold_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "enquiry_listing_id_index" ON "enquiry" USING btree ("listing_id");--> statement-breakpoint
CREATE INDEX "listing_status_index" ON "listing" USING btree ("status");--> statement-breakpoint
CREATE INDEX "online_checkout_expires_at_index" ON "online_checkout" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "online_checkout_points_hold_id_index" ON "online_checkout" USING btree ("points_hold_id");--> statement-breakpoint
CREATE INDEX "payment_branch_id_paid_at_method_index" ON "payment" USING btree ("branch_id","paid_at","method");--> statement-breakpoint
CREATE INDEX "payment_job_id_index" ON "payment" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "payment_booking_id_index" ON "payment" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "payment_car_sale_id_index" ON "payment" USING btree ("car_sale_id");--> statement-breakpoint
CREATE INDEX "payment_company_id_index" ON "payment" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "payment_method_index" ON "payment" USING btree ("method");--> statement-breakpoint
CREATE INDEX "payment_paid_at_index" ON "payment" USING btree ("paid_at");--> statement-breakpoint
CREATE INDEX "payment_refunds_payment_id_index" ON "payment" USING btree ("refunds_payment_id");--> statement-breakpoint
CREATE INDEX "payment_replaces_payment_id_index" ON "payment" USING btree ("replaces_payment_id");--> statement-breakpoint
CREATE INDEX "refund_request_job_id_index" ON "refund_request" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "refund_request_car_sale_id_index" ON "refund_request" USING btree ("car_sale_id");--> statement-breakpoint
CREATE INDEX "refund_request_status_index" ON "refund_request" USING btree ("status");--> statement-breakpoint
CREATE INDEX "adjustment_request_customer_id_index" ON "adjustment_request" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "adjustment_request_status_index" ON "adjustment_request" USING btree ("status");--> statement-breakpoint
CREATE INDEX "points_hold_customer_id_index" ON "points_hold" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "points_hold_lot_lot_id_index" ON "points_hold_lot" USING btree ("lot_id");--> statement-breakpoint
CREATE INDEX "points_lot_customer_id_status_expires_at_index" ON "points_lot" USING btree ("customer_id","status","expires_at");--> statement-breakpoint
CREATE INDEX "points_lot_status_available_at_index" ON "points_lot" USING btree ("status","available_at");--> statement-breakpoint
CREATE INDEX "points_lot_company_id_status_index" ON "points_lot" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "points_lot_available_at_index" ON "points_lot" USING btree ("available_at");--> statement-breakpoint
CREATE INDEX "points_lot_expires_at_index" ON "points_lot" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "points_lot_job_id_index" ON "points_lot" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "points_lot_car_sale_id_index" ON "points_lot" USING btree ("car_sale_id");--> statement-breakpoint
CREATE INDEX "points_lot_referral_id_index" ON "points_lot" USING btree ("referral_id");--> statement-breakpoint
CREATE INDEX "points_lot_voucher_id_index" ON "points_lot" USING btree ("voucher_id");--> statement-breakpoint
CREATE INDEX "points_lot_origin_lot_id_index" ON "points_lot" USING btree ("origin_lot_id");--> statement-breakpoint
CREATE INDEX "points_movement_customer_id_at_index" ON "points_movement" USING btree ("customer_id","at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "points_movement_type_at_index" ON "points_movement" USING btree ("type","at");--> statement-breakpoint
CREATE INDEX "points_movement_company_id_index" ON "points_movement" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "points_movement_lot_lot_id_index" ON "points_movement_lot" USING btree ("lot_id");--> statement-breakpoint
CREATE INDEX "referral_referrer_customer_id_index" ON "referral" USING btree ("referrer_customer_id");--> statement-breakpoint
CREATE INDEX "reward_company_id_index" ON "reward" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "reward_service_id_index" ON "reward" USING btree ("service_id");--> statement-breakpoint
CREATE INDEX "tier_change_customer_id_index" ON "tier_change" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "voucher_customer_id_status_expires_at_index" ON "voucher" USING btree ("customer_id","status","expires_at");--> statement-breakpoint
CREATE INDEX "voucher_reward_id_index" ON "voucher" USING btree ("reward_id");--> statement-breakpoint
CREATE INDEX "voucher_expires_at_index" ON "voucher" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "auth_token_login_id_index" ON "auth_token" USING btree ("login_id");--> statement-breakpoint
CREATE INDEX "otp_code_phone_index" ON "otp_code" USING btree ("phone");--> statement-breakpoint
CREATE INDEX "session_login_id_revoked_at_index" ON "session" USING btree ("login_id","revoked_at");--> statement-breakpoint
CREATE INDEX "session_expires_at_index" ON "session" USING btree ("expires_at");