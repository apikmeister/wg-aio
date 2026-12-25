import * as v from "@wg/contract";
import { pgEnum } from "drizzle-orm/pg-core";

export const language = pgEnum("language", v.LANGUAGES);
export const theme = pgEnum("theme", v.THEMES);
export const sizeClass = pgEnum("size_class", v.SIZE_CLASSES);
export const tier = pgEnum("tier", v.TIERS);
export const staffRole = pgEnum("staff_role", v.STAFF_ROLES);
export const site = pgEnum("site", v.SITES);
export const sessionSite = pgEnum("session_site", v.SESSION_SITES);

export const closedDateKind = pgEnum("closed_date_kind", v.CLOSED_DATE_KINDS);
export const bayType = pgEnum("bay_type", v.BAY_TYPES);
export const servicePricing = pgEnum("service_pricing", v.SERVICE_PRICING);

export const otpPurpose = pgEnum("otp_purpose", v.OTP_PURPOSES);
export const authTokenKind = pgEnum("auth_token_kind", v.AUTH_TOKEN_KINDS);

export const transferStatus = pgEnum("transfer_status", v.TRANSFER_STATUSES);
export const termsChannel = pgEnum("terms_channel", v.TERMS_CHANNELS);

export const bookingKind = pgEnum("booking_kind", v.BOOKING_KINDS);
export const bookingStatus = pgEnum("booking_status", v.BOOKING_STATUSES);
export const depositOutcome = pgEnum("deposit_outcome", v.DEPOSIT_OUTCOMES);
export const bookingSource = pgEnum("booking_source", v.BOOKING_SOURCES);
export const walkInStatus = pgEnum("walk_in_status", v.WALK_IN_STATUSES);

export const quotationRequestStatus = pgEnum("quotation_request_status", v.QUOTATION_REQUEST_STATUSES);
export const quotationStatus = pgEnum("quotation_status", v.QUOTATION_STATUSES);

export const jobStep = pgEnum("job_step", v.JOB_STEPS);
export const agreedWorkStatus = pgEnum("agreed_work_status", v.AGREED_WORK_STATUSES);
export const agreedWorkApproval = pgEnum("agreed_work_approval", v.AGREED_WORK_APPROVALS);
export const jobEventKind = pgEnum("job_event_kind", v.JOB_EVENT_KINDS);
export const photoPurpose = pgEnum("photo_purpose", v.PHOTO_PURPOSES);
export const uploadStatus = pgEnum("upload_status", v.UPLOAD_STATUSES);

export const paymentKind = pgEnum("payment_kind", v.PAYMENT_KINDS);
export const paymentChannel = pgEnum("payment_channel", v.PAYMENT_CHANNELS);
export const paymentMethod = pgEnum("payment_method", v.PAYMENT_METHODS);
export const paymentStatus = pgEnum("payment_status", v.PAYMENT_STATUSES);
export const checkoutPurpose = pgEnum("checkout_purpose", v.CHECKOUT_PURPOSES);
export const checkoutStatus = pgEnum("checkout_status", v.CHECKOUT_STATUSES);
export const refundRequestStatus = pgEnum("refund_request_status", v.REFUND_REQUEST_STATUSES);

export const lotCategory = pgEnum("lot_category", v.LOT_CATEGORIES);
export const lotStatus = pgEnum("lot_status", v.LOT_STATUSES);
export const movementType = pgEnum("movement_type", v.MOVEMENT_TYPES);
export const movementCategory = pgEnum("movement_category", v.MOVEMENT_CATEGORIES);
export const holdStatus = pgEnum("hold_status", v.HOLD_STATUSES);
export const adjustmentCategory = pgEnum("adjustment_category", v.ADJUSTMENT_CATEGORIES);
export const adjustmentStatus = pgEnum("adjustment_status", v.ADJUSTMENT_STATUSES);
export const tierChangeReason = pgEnum("tier_change_reason", v.TIER_CHANGE_REASONS);
export const voucherKind = pgEnum("voucher_kind", v.VOUCHER_KINDS);
export const voucherStatus = pgEnum("voucher_status", v.VOUCHER_STATUSES);
export const referralChannel = pgEnum("referral_channel", v.REFERRAL_CHANNELS);
export const referralStatus = pgEnum("referral_status", v.REFERRAL_STATUSES);

export const listingStatus = pgEnum("listing_status", v.LISTING_STATUSES);
export const carCondition = pgEnum("car_condition", v.CAR_CONDITIONS);
export const carBody = pgEnum("car_body", v.CAR_BODIES);
export const gearbox = pgEnum("gearbox", v.GEARBOXES);
export const fuel = pgEnum("fuel", v.FUELS);
export const drive = pgEnum("drive", v.DRIVES);
export const serviceHistory = pgEnum("service_history", v.SERVICE_HISTORIES);
export const enquiryStatus = pgEnum("enquiry_status", v.ENQUIRY_STATUSES);
export const carSaleStatus = pgEnum("car_sale_status", v.CAR_SALE_STATUSES);

export const messageChannel = pgEnum("message_channel", v.MESSAGE_CHANNELS);
