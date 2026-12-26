import type { PgTable } from "drizzle-orm/pg-core";
import * as s from "../../db/schema/index.js";

// in foreign-key order, so a plain insert in this order never trips a reference
export const SEED_TABLES = {
  company: s.company,
  branch: s.branch,
  branchHours: s.branchHours,
  closedDate: s.closedDate,
  bay: s.bay,
  service: s.service,
  serviceRate: s.serviceRate,
  branchService: s.branchService,
  setting: s.setting,
  bookingTermsVersion: s.bookingTermsVersion,
  reward: s.reward,
  customer: s.customer,
  login: s.login,
  vehicle: s.vehicle,
  listing: s.listing,
  carSale: s.carSale,
  voucher: s.voucher,
  ownershipTransfer: s.ownershipTransfer,
  quotationRequest: s.quotationRequest,
  quotation: s.quotation,
  quotationLine: s.quotationLine,
  booking: s.booking,
  bookingLine: s.bookingLine,
  job: s.job,
  agreedWork: s.agreedWork,
  agreedWorkLine: s.agreedWorkLine,
  jobEvent: s.jobEvent,
  bayClaim: s.bayClaim,
  walkInEntry: s.walkInEntry,
  payment: s.payment,
  refundRequest: s.refundRequest,
  pointsLot: s.pointsLot,
  pointsMovement: s.pointsMovement,
  pointsMovementLot: s.pointsMovementLot,
  adjustmentRequest: s.adjustmentRequest,
  tierChange: s.tierChange,
  warranty: s.warranty,
  careReminder: s.careReminder,
  enquiry: s.enquiry,
  termsAcceptance: s.termsAcceptance,
  devInboxMessage: s.devInboxMessage,
  notification: s.notification,
  auditLog: s.auditLog,
} satisfies Record<string, PgTable>;

type Tables = typeof SEED_TABLES;
export type Row<K extends keyof Tables> = Tables[K]["$inferInsert"];
export type Rows = { [K in keyof Tables]: Row<K>[] };

export const emptyRows = (): Rows =>
  Object.fromEntries(Object.keys(SEED_TABLES).map((k) => [k, []])) as unknown as Rows;
