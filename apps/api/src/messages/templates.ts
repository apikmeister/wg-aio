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
  emailVerify: {
    en: "Confirm this email for your Wheelersgate account here: {link}. The link works for 24 hours.",
    ms: "Sahkan e-mel ini untuk akaun Wheelersgate anda di sini: {link}. Pautan sah selama 24 jam.",
    "zh-CN": "请在此确认您 Wheelersgate 账户的邮箱：{link}。链接 24 小时内有效。",
  },
  emailChanged: {
    en: "The email on your Wheelersgate account has been changed to another address. If you didn't do this, contact any Wheelersgate branch.",
    ms: "E-mel pada akaun Wheelersgate anda telah ditukar kepada alamat lain. Jika bukan anda yang membuatnya, hubungi mana-mana cawangan Wheelersgate.",
    "zh-CN": "您 Wheelersgate 账户的邮箱已更改为其他地址。如果这不是您本人操作，请联系任何一家 Wheelersgate 分店。",
  },
  emailInUse: {
    en: "Someone asked to add this email to another Wheelersgate account. It stays with your account and nothing has changed. If it wasn't you, you can ignore this.",
    ms: "Seseorang meminta untuk menambah e-mel ini pada akaun Wheelersgate yang lain. E-mel ini kekal pada akaun anda dan tiada apa-apa yang berubah. Jika bukan anda, abaikan mesej ini.",
    "zh-CN":
      "有人请求将此邮箱添加到另一个 Wheelersgate 账户。该邮箱仍属于您的账户，没有任何更改。如果不是您本人操作，请忽略此消息。",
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
  pointsEarned: {
    en: "You earned {points} WG Club Points for job {code}. They can be spent from {date}.",
    ms: "Anda memperoleh {points} Mata WG Club untuk kerja {code}. Mata ini boleh dibelanjakan mulai {date}.",
    "zh-CN": "您的工单 {code} 获得 {points} WG Club 积分，可于 {date} 起使用。",
  },
  carPointsEarned: {
    en: "You earned {points} WG Club Points on your {car}. They can be spent from {date}.",
    ms: "Anda memperoleh {points} Mata WG Club untuk {car} anda. Mata ini boleh dibelanjakan mulai {date}.",
    "zh-CN": "您购买的 {car} 获得 {points} WG Club 积分，可于 {date} 起使用。",
  },
  clubInvite: {
    en: "Thank you for buying your {car} from Wheelersgate Automotives. You're now in WG Club, with a Ceramic Coating Voucher waiting for you. Sign in with this number: {link}",
    ms: "Terima kasih kerana membeli {car} anda daripada Wheelersgate Automotives. Anda kini ahli WG Club, dengan Baucar Ceramic Coating menanti anda. Log masuk dengan nombor ini: {link}",
    "zh-CN":
      "感谢您在 Wheelersgate Automotives 购买 {car}。您现已成为 WG Club 会员，并获赠一张 Ceramic Coating 优惠券。请用此号码登录：{link}",
  },
  referralEarned: {
    en: "You earned {points} WG Club Points for a referral. They can be spent from {date}.",
    ms: "Anda memperoleh {points} Mata WG Club daripada rujukan. Mata ini boleh dibelanjakan mulai {date}.",
    "zh-CN": "您通过推荐获得 {points} WG Club 积分，可于 {date} 起使用。",
  },
  tierUp: {
    en: "Congratulations, you're now WG Club {tier}! Enjoy {discount}% off detailing and {multiplier}× Points.",
    ms: "Tahniah, anda kini WG Club {tier}! Nikmati diskaun {discount}% untuk detailing dan {multiplier}× Mata.",
    "zh-CN": "恭喜您升级为 WG Club {tier} 会员！享受美容服务 {discount}% 折扣及 {multiplier} 倍积分。",
  },
  tierDown: {
    en: "Your WG Club Tier is now {tier}, after this month's check of the Qualifying Points you earned in the last 12 months.",
    ms: "Tahap WG Club anda kini {tier}, selepas semakan bulanan Mata Layak yang anda peroleh dalam 12 bulan lalu.",
    "zh-CN": "根据本月对您过去 12 个月合格积分的检查，您的 WG Club 等级现为 {tier}。",
  },
  pointsExpiring: {
    en: "{points} of your WG Club Points expire on {date}. Spend them at any WG Detailing Branch.",
    ms: "{points} Mata WG Club anda akan luput pada {date}. Gunakannya di mana-mana cawangan WG Detailing.",
    "zh-CN": "您有 {points} WG Club 积分将于 {date} 到期，可在任何 WG Detailing 分店使用。",
  },
  voucherExpiring: {
    en: "Your WG Club Voucher {name} expires on {date}. An unused Voucher returns nothing, so use it before then.",
    ms: "Baucar WG Club anda {name} akan luput pada {date}. Baucar yang tidak digunakan tidak dipulangkan, jadi gunakannya sebelum itu.",
    "zh-CN": "您的 WG Club 优惠券 {name} 将于 {date} 到期。未使用的优惠券不予退还，请在此之前使用。",
  },
  careReminder: {
    en: "It's time for your {vehicle}'s coating care wash. Book a Premium Car Wash at any WG Detailing Branch to keep the coating at its best.",
    ms: "Sudah tiba masa cucian penjagaan salutan untuk {vehicle} anda. Tempah Premium Car Wash di mana-mana cawangan WG Detailing untuk memastikan salutan sentiasa terbaik.",
    "zh-CN": "您的 {vehicle} 镀膜该做养护洗车了。请到任意 WG Detailing 分店预约 Premium Car Wash，让镀膜保持最佳状态。",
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
