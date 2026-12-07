import type { LANGUAGES } from "@wg/contract";

type Language = (typeof LANGUAGES)[number];

const TEMPLATES = {
  otp: {
    en: "Your Wheelersgate code is {code}. It expires in 5 minutes. Never share it with anyone.",
    ms: "Kod Wheelersgate anda ialah {code}. Sah selama 5 minit. Jangan kongsi dengan sesiapa.",
    "zh-CN": "您的 Wheelersgate 验证码是 {code}，5 分钟内有效。请勿告诉任何人。",
  },
  staffInvite: {
    en: "You've been invited to the Wheelersgate Admin Portal. Set your password here: {link}",
    ms: "Anda dijemput ke Portal Admin Wheelersgate. Tetapkan kata laluan anda di sini: {link}",
    "zh-CN": "您已受邀加入 Wheelersgate 管理后台。请在此设置密码：{link}",
  },
  passwordReset: {
    en: "Reset your Wheelersgate password here: {link}. The link works for 1 hour.",
    ms: "Tetapkan semula kata laluan Wheelersgate anda di sini: {link}. Pautan sah selama 1 jam.",
    "zh-CN": "请在此重设您的 Wheelersgate 密码：{link}。链接 1 小时内有效。",
  },
  bookingConfirmed: {
    en: "Your Wheelersgate booking {code} is confirmed: {branch}, drop off {start}, ready around {ready}. Show the QR in the app when you arrive.",
    ms: "Tempahan Wheelersgate {code} anda disahkan: {branch}, hantar kereta {start}, siap sekitar {ready}. Tunjukkan kod QR dalam aplikasi apabila tiba.",
    "zh-CN":
      "您的 Wheelersgate 预约 {code} 已确认：{branch}，{start} 送车，预计 {ready} 完成。到店时请出示应用中的二维码。",
  },
  depositLink: {
    en: "Pay the {amount} deposit for your Wheelersgate booking {code} at {branch}, drop off {start}, here: {link}. We hold the time for {minutes} minutes.",
    ms: "Bayar deposit {amount} untuk tempahan Wheelersgate {code} anda di {branch}, hantar kereta {start}, di sini: {link}. Masa ditahan selama {minutes} minit.",
    "zh-CN":
      "请在此支付您在 Wheelersgate {branch} 的预约 {code}（{start} 送车）的订金 {amount}：{link}。时段为您保留 {minutes} 分钟。",
  },
  agreedWorkChanged: {
    en: "The work agreed for your Wheelersgate job {code} has changed. The new total is {total}, down from {booked}.",
    ms: "Kerja yang dipersetujui untuk kerja Wheelersgate {code} anda telah berubah. Jumlah baharu ialah {total}, turun daripada {booked}.",
    "zh-CN": "您的 Wheelersgate 工单 {code} 的约定工作已更改。新总额为 {total}，原为 {booked}。",
  },
  agreedWorkApprove: {
    en: "The work for your Wheelersgate job {code} has changed. The new total is {total}, up from {booked}. Please approve or decline it here: {link}",
    ms: "Kerja untuk kerja Wheelersgate {code} anda telah berubah. Jumlah baharu ialah {total}, naik daripada {booked}. Sila setuju atau tolak di sini: {link}",
    "zh-CN": "您的 Wheelersgate 工单 {code} 的工作已更改。新总额为 {total}，原为 {booked}。请在此同意或拒绝：{link}",
  },
  jobProblem: {
    en: "{by} reported a problem on job {code} ({vehicle}, Bay {bay}): {note}",
    ms: "{by} melaporkan masalah pada kerja {code} ({vehicle}, Bay {bay}): {note}",
    "zh-CN": "{by} 报告了工单 {code}（{vehicle}，车位 {bay}）的问题：{note}",
  },
  bookingMoved: {
    en: "Your Wheelersgate booking {code} at {branch} on {start} has moved to Bay {bay}. The time stays the same.",
    ms: "Tempahan Wheelersgate {code} anda di {branch} pada {start} telah dipindahkan ke Bay {bay}. Masanya kekal sama.",
    "zh-CN": "您在 Wheelersgate {branch} 的预约 {code}（{start}）已改到 {bay} 号工位，时间不变。",
  },
  bookingRescheduled: {
    en: "Your Wheelersgate booking {code} at {branch} has moved to {start}, Bay {bay}, ready around {ready}.",
    ms: "Tempahan Wheelersgate {code} anda di {branch} telah dipindahkan ke {start}, Bay {bay}, siap sekitar {ready}.",
    "zh-CN": "您在 Wheelersgate {branch} 的预约 {code} 已改到 {start}，{bay} 号工位，预计 {ready} 完成。",
  },
  delayNotice: {
    en: "The car before yours at Wheelersgate {branch} is taking longer, so booking {code} on {start} may start late. We'll be in touch shortly.",
    ms: "Kereta sebelum anda di Wheelersgate {branch} mengambil masa lebih lama, jadi tempahan {code} pada {start} mungkin bermula lewat. Kami akan menghubungi anda sebentar lagi.",
    "zh-CN":
      "Wheelersgate {branch} 的前一辆车需要更长时间，您在 {start} 的预约 {code} 可能会延后开始。我们会尽快与您联系。",
  },
  jobReady: {
    en: "Your {vehicle} is ready at Wheelersgate {branch}. See the bill for job {code} and pay here: {link}",
    ms: "{vehicle} anda sudah siap di Wheelersgate {branch}. Lihat bil untuk kerja {code} dan bayar di sini: {link}",
    "zh-CN": "您的 {vehicle} 已在 Wheelersgate {branch} 完工。请在此查看工单 {code} 的账单并付款：{link}",
  },
  yourTurn: {
    en: "It's your turn at Wheelersgate {branch}. Please bring your car to Bay {bay}.",
    ms: "Giliran anda di Wheelersgate {branch}. Sila bawa kereta anda ke Bay {bay}.",
    "zh-CN": "轮到您了！请将车辆开到 Wheelersgate {branch} 的 {bay} 号工位。",
  },
} satisfies Record<string, Record<Language, string>>;

export type TemplateName = keyof typeof TEMPLATES;

export function render(name: TemplateName, language: Language, values: Record<string, string>) {
  return TEMPLATES[name][language].replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");
}
