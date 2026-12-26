export const LANGUAGES = ["en", "ms", "zh-CN"] as const;
export type Language = (typeof LANGUAGES)[number];
export const THEMES = ["light", "dark"] as const;
// what a person picks: a theme, or whatever their phone is set to
export const THEME_CHOICES = [...THEMES, "system"] as const;
export const SIZE_CLASSES = ["S", "M", "L", "XL"] as const;
export const TIERS = ["silver", "gold", "platinum", "black"] as const;
export type Tier = (typeof TIERS)[number];
export const STAFF_ROLES = ["owner", "branch_manager", "front_desk", "detailer", "sales"] as const;
// the Staff roles that belong to one Branch
export const BRANCH_ROLES = [
  "branch_manager",
  "front_desk",
  "detailer",
] as const satisfies readonly (typeof STAFF_ROLES)[number][];
export const SITES = ["root", "club", "admin"] as const;
export const SESSION_SITES = ["club", "admin"] as const;

export const CLOSED_DATE_KINDS = ["public_holiday", "branch"] as const;
export const BAY_TYPES = ["wash", "general", "film"] as const;
export const SERVICE_PRICING = ["size_class", "quotation"] as const;

export const OTP_PURPOSES = ["sign_in", "change_phone"] as const;
export const AUTH_TOKEN_KINDS = ["staff_invite", "password_reset", "email_verify", "site_hop"] as const;

export const TRANSFER_STATUSES = ["held", "confirmed", "cancelled"] as const;
export const TERMS_CHANNELS = ["online", "at_checkin"] as const;

export const BOOKING_KINDS = ["service", "inspection_visit", "quotation_work"] as const;
export const BOOKING_STATUSES = ["tentative", "confirmed", "checked_in", "cancelled", "no_show", "released"] as const;
export const DEPOSIT_OUTCOMES = ["kept", "refunded", "applied"] as const;
export const BOOKING_SOURCES = ["online", "staff"] as const;
export const WALK_IN_STATUSES = ["waiting", "assigned", "left"] as const;

export const QUOTATION_REQUEST_STATUSES = ["open", "quoted", "inspection_booked", "closed"] as const;
export const QUOTATION_STATUSES = ["issued", "accepted", "declined", "expired", "replaced"] as const;

export const JOB_STEPS = ["checked_in", "in_progress", "qc", "ready", "collected", "cancelled"] as const;
// the dots on the Detailer's view, in order; a checked-in Job is on Agreed Work once that's sent or decided
export const DETAILER_STAGES = [
  "check_in",
  "agreed_work",
  "in_progress",
  "qc",
  "ready",
  "collected",
  "cancelled",
] as const;
export const AGREED_WORK_STATUSES = ["proposed", "agreed", "declined", "superseded"] as const;
export const AGREED_WORK_APPROVALS = ["in_app", "in_person", "price_down"] as const;
export const JOB_EVENT_KINDS = [
  "step",
  "extend",
  "assign",
  "qc_pass",
  "qc_send_back",
  "problem",
  "problem_handled",
  "photo",
  "agreed_work",
  "payment",
] as const;
export const PHOTO_PURPOSES = [
  "job_before",
  "job_after",
  "job_progress",
  "job_problem",
  "quotation_request",
  "listing",
] as const;
export const UPLOAD_STATUSES = ["issued", "clean", "rejected"] as const;

export const PAYMENT_KINDS = ["deposit", "balance", "car_sale", "refund"] as const;
export const PAYMENT_CHANNELS = ["counter", "online", "showroom"] as const;
// no cash, on purpose
export const PAYMENT_METHODS = [
  "duitnow_qr",
  "debit_card",
  "credit_card",
  "fpx",
  "card",
  "bank_transfer",
  "financing",
] as const;
// what the mock payment page offers
export const ONLINE_METHODS = ["duitnow_qr", "fpx", "card"] as const;
// what Front Desk records at the counter
export const COUNTER_METHODS = ["duitnow_qr", "debit_card", "credit_card"] as const;
// what Sales records for a car
export const CAR_SALE_METHODS = ["bank_transfer", "financing", "card"] as const;
export const PAYMENT_STATUSES = ["succeeded", "voided"] as const;
export const CHECKOUT_PURPOSES = ["deposit", "job_balance"] as const;
export const CHECKOUT_STATUSES = ["open", "succeeded", "failed", "expired"] as const;
export const REFUND_REQUEST_STATUSES = ["open", "approved", "rejected"] as const;
export const REFUND_KINDS = ["job", "car_sale"] as const;
export type RefundKind = (typeof REFUND_KINDS)[number];

export const LOT_CATEGORIES = [
  "job_payment",
  "car_purchase",
  "referral_referrer",
  "referral_new",
  "goodwill",
  "correction",
  "compensation",
  "data_migration",
  "voucher_cancelled",
  "refund_return",
  "merge_in",
] as const;
export const LOT_STATUSES = ["pending", "available", "frozen", "closed"] as const;
export const MOVEMENT_TYPES = [
  "earn",
  "spend",
  "expire",
  "clawback",
  "adjust",
  "return",
  "merge",
  "debt_repayment",
] as const;
export const MOVEMENT_CATEGORIES = [
  "job_payment",
  "car_purchase",
  "referral_referrer",
  "referral_new",
  "detailing_checkout",
  "car_purchase_discount",
  "reward_redemption",
  "scheduled_expiry",
  "job_refund",
  "car_sale_cancellation",
  "goodwill",
  "correction",
  "compensation",
  "data_migration",
  "voucher_cancelled",
  "refund_return",
  "merge_out",
  "merge_in",
  "debt_repayment",
] as const;
export const HOLD_STATUSES = ["held", "spent", "released"] as const;
// how the Service list is grouped: Wash, Polish & coating, Glass & lights, Interior, Film, Other
export const SERVICE_GROUPS = ["wash", "polish_coating", "glass_lights", "interior", "film", "other"] as const;
// why Points can't be spent for now: a payment in progress, or an open Refund Request
export const HELD_POINTS_REASONS = ["payment", "refund_request"] as const;
export const ADJUSTMENT_CATEGORIES = ["goodwill", "correction", "compensation", "data_migration"] as const;
export const ADJUSTMENT_STATUSES = ["applied", "pending", "rejected"] as const;
// a Branch Manager's adjustment up to this many Points either way applies at once
export const ADJUSTMENT_LIMIT = 500;
export const TIER_CHANGE_REASONS = ["qualifying_up", "monthly_check", "black_invite", "merge"] as const;
export const COMPANY_CODES = ["wg_detailing", "wg_automotives"] as const;
export type CompanyCode = (typeof COMPANY_CODES)[number];
export const VOUCHER_KINDS = ["reward", "welcome_ceramic"] as const;
export const VOUCHER_STATUSES = ["active", "used", "cancelled", "expired"] as const;
export const REFERRAL_CHANNELS = ["link", "code_at_signup", "front_desk"] as const;
export const MERGE_BLOCKERS = ["points_on_hold", "refund_open", "already_merged", "staff_login"] as const;
export const REFERRAL_STATUSES = ["waiting_first_job", "rewarded"] as const;
export const REFERRAL_OUTCOMES = [
  "applied",
  "not-at-signup",
  "unknown-code",
  "own-code",
  "already-referred",
  "after-first-job",
] as const;
export const NOTIFICATION_TARGETS = ["booking", "job", "voucher", "vehicle", "points", "tier"] as const;

export const LISTING_STATUSES = ["draft", "available", "reserved", "sold"] as const;
export const CAR_CONDITIONS = ["used", "recond", "new"] as const;
export const CAR_BODIES = [
  "sedan",
  "hatchback",
  "suv",
  "mpv",
  "coupe",
  "convertible",
  "wagon",
  "pickup",
  "van",
] as const;
export const GEARBOXES = ["automatic", "manual"] as const;
export const FUELS = ["petrol", "diesel", "hybrid", "plug_in_hybrid", "electric"] as const;
export const DRIVES = ["fwd", "rwd", "awd"] as const;
export const SERVICE_HISTORIES = ["full_dealer", "full", "partial", "none"] as const;
// ticked in the listing form, named in each language on the site
export const CAR_FEATURES = [
  "reverse_camera",
  "camera_360",
  "parking_sensors",
  "keyless_entry",
  "push_start",
  "cruise_control",
  "adaptive_cruise",
  "lane_assist",
  "blind_spot",
  "auto_braking",
  "apple_carplay",
  "android_auto",
  "navigation",
  "premium_audio",
  "head_up_display",
  "digital_cluster",
  "wireless_charging",
  "leather_seats",
  "power_seats",
  "heated_seats",
  "ventilated_seats",
  "memory_seats",
  "dual_zone_ac",
  "rear_ac",
  "sunroof",
  "power_tailgate",
  "led_headlights",
  "auto_headlights",
  "rain_sensor",
  "ambient_lighting",
  "alloy_wheels",
  "tyre_pressure",
] as const;
export type CarFeature = (typeof CAR_FEATURES)[number];
export const ENQUIRY_STATUSES = ["open", "closed"] as const;
export const CAR_SALE_STATUSES = ["completed", "partly_refunded", "refunded"] as const;

export const MESSAGE_CHANNELS = ["whatsapp", "sms", "email"] as const;

// everything the audit log records; the web words each one
export const AUDIT_ACTIONS = [
  "agreed_work.agree",
  "agreed_work.approve",
  "agreed_work.decline",
  "agreed_work.send",
  "auth.email_verified",
  "auth.invite_accepted",
  "auth.locked",
  "auth.password_change_failed",
  "auth.password_changed",
  "auth.password_reset",
  "auth.password_set",
  "auth.phone_changed",
  "auth.pin_locked",
  "auth.pin_set",
  "auth.reauth_failed",
  "auth.sessions_revoked",
  "auth.sign_in",
  "auth.sign_in_failed",
  "auth.sign_out",
  "booking.auto_move",
  "booking.cancel",
  "booking.clash",
  "booking.confirm",
  "booking.create",
  "booking.deposit_link_sent",
  "booking.move",
  "booking.no_show",
  "booking.release",
  "booking.reschedule",
  "booking.undo_no_show",
  "car_sale.create",
  "checkout.start",
  "customer.create",
  "customer.merge",
  "customer.view",
  "demo.clock_move",
  "demo.reset",
  "enquiry.close",
  "enquiry.reopen",
  "job.advance",
  "job.assign",
  "job.cancel",
  "job.checkin",
  "job.checkin_edit",
  "job.checkin_undo",
  "job.collect",
  "job.extend",
  "job.problem",
  "job.problem_handled",
  "job.qc",
  "listing.create",
  "listing.edit",
  "listing.status",
  "ownership.cancel",
  "ownership.confirm",
  "ownership.transfer",
  "payment.create",
  "payment.refund",
  "payment.void",
  "points.adjust",
  "points.adjustment_reject",
  "points.adjustment_request",
  "points.available",
  "points.clawback",
  "points.debt_repay",
  "points.earn",
  "points.expire",
  "points.return",
  "points.spend",
  "profile.update",
  "quotation.accept",
  "quotation.decline",
  "quotation.issue",
  "referral.captured",
  "refund.approve",
  "refund.raise",
  "refund.reject",
  "report.export",
  "settings.bays",
  "settings.booking_terms",
  "settings.branch_hours",
  "settings.branch_services",
  "settings.care_reminder",
  "settings.closed_dates",
  "settings.club",
  "settings.durations",
  "settings.prices",
  "settings.public_holidays",
  "settings.rewards",
  "settings.showroom_contact",
  "staff.branch_changed",
  "staff.deactivated",
  "staff.invited",
  "staff.password_reset_forced",
  "staff.role_changed",
  "terms.accept",
  "tier.black_invite",
  "tier.change",
  "vehicle.add",
  "vehicle.transfer.hold",
  "vehicle.transfer.reverse",
  "voucher.cancel",
  "voucher.expire",
  "voucher.issue",
  "voucher.restore",
  "voucher.use",
  "walk_in.assign",
  "walk_in.register",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];
