import { eq } from "drizzle-orm";
import type { LANGUAGES, MOVEMENT_CATEGORIES } from "@wg/contract";
import type { Db } from "../db/client.js";
import { customer, notification } from "../db/schema/index.js";
import type { Outbox } from "../messages/outbox.js";
import { render } from "../messages/templates.js";
import type { TemplateName } from "../messages/templates.js";
import { mytDay } from "../time.js";

type Language = (typeof LANGUAGES)[number];

// 20/12/2026, in MYT
export const dayOnly = (at: Date) => mytDay(at).split("-").reverse().join("/");

type Tell = { event: string; template: TemplateName; values: Record<string, string>; params: Record<string, unknown> };

// a WhatsApp in the Customer's message language, and the same on their bell
export async function tellCustomer(
  via: Pick<Db, "select" | "insert">,
  outbox: Outbox,
  customerId: string,
  { event, template, values, params }: Tell,
) {
  const [to] = await via
    .select({ phone: customer.phone, language: customer.messageLanguage })
    .from(customer)
    .where(eq(customer.id, customerId));
  await outbox.send(
    {
      channel: "whatsapp",
      toCustomerId: customerId,
      toAddress: to!.phone,
      language: to!.language,
      event,
      body: render(template, to!.language, values),
    },
    via,
  );
  await via.insert(notification).values({ customerId, event, params });
}

type Category = (typeof MOVEMENT_CATEGORIES)[number];

const LABELS: Record<Category, Record<Language, string>> = {
  job_payment: {
    en: "Earned on a detailing job",
    ms: "Diperoleh daripada kerja detailing",
    "zh-CN": "美容服务所得",
  },
  car_purchase: { en: "Earned on a car purchase", ms: "Diperoleh daripada pembelian kereta", "zh-CN": "购车所得" },
  referral_referrer: {
    en: "Referral reward for inviting a friend",
    ms: "Ganjaran rujukan kerana menjemput rakan",
    "zh-CN": "推荐好友奖励",
  },
  referral_new: {
    en: "Welcome reward for joining by referral",
    ms: "Ganjaran kerana menyertai melalui rujukan",
    "zh-CN": "受邀加入奖励",
  },
  detailing_checkout: {
    en: "Spent at a detailing checkout",
    ms: "Dibelanjakan semasa bayaran detailing",
    "zh-CN": "美容服务结账抵扣",
  },
  car_purchase_discount: {
    en: "Spent on a car purchase discount",
    ms: "Dibelanjakan untuk diskaun pembelian kereta",
    "zh-CN": "购车折扣抵扣",
  },
  reward_redemption: { en: "Spent on a Reward", ms: "Dibelanjakan untuk Ganjaran", "zh-CN": "兑换奖励" },
  scheduled_expiry: { en: "Expired", ms: "Luput", "zh-CN": "已过期" },
  job_refund: {
    en: "Taken back after a job refund",
    ms: "Ditarik balik selepas bayaran balik kerja",
    "zh-CN": "服务退款扣回",
  },
  car_sale_cancellation: {
    en: "Taken back after a car sale was cancelled",
    ms: "Ditarik balik selepas jualan kereta dibatalkan",
    "zh-CN": "购车取消扣回",
  },
  goodwill: { en: "Goodwill Points", ms: "Mata muhibah", "zh-CN": "善意积分" },
  correction: { en: "Correction", ms: "Pembetulan", "zh-CN": "更正" },
  compensation: { en: "Compensation", ms: "Pampasan", "zh-CN": "补偿" },
  data_migration: {
    en: "Carried over from the old loyalty records",
    ms: "Dibawa dari rekod kesetiaan lama",
    "zh-CN": "旧会员记录转入",
  },
  voucher_cancelled: {
    en: "Returned from a cancelled Voucher",
    ms: "Dipulangkan daripada Baucar yang dibatalkan",
    "zh-CN": "取消优惠券退回",
  },
  refund_return: { en: "Returned after a refund", ms: "Dipulangkan selepas bayaran balik", "zh-CN": "退款退回" },
  merge_out: {
    en: "Moved to your other account",
    ms: "Dipindahkan ke akaun anda yang lain",
    "zh-CN": "转至您的另一账户",
  },
  merge_in: {
    en: "Moved from your other account",
    ms: "Dipindahkan dari akaun anda yang lain",
    "zh-CN": "从您的另一账户转入",
  },
  debt_repayment: {
    en: "Used to repay Points Debt",
    ms: "Digunakan untuk membayar Hutang Mata",
    "zh-CN": "用于偿还积分欠款",
  },
};

export const movementLabel = (category: Category, language: Language) => LABELS[category][language];
