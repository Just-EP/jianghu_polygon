import nodemailer from "nodemailer";

const HOST = process.env.SMTP_HOST || "smtp.qq.com";
const PORT = Number(process.env.SMTP_PORT || 465);
const USER = process.env.SMTP_USER || "";
const PASS = process.env.SMTP_PASS || "";
const FROM_NAME = process.env.SMTP_FROM_NAME || "江湖·低多边形";
const FROM = process.env.SMTP_FROM || USER;

export const mailConfigured = Boolean(USER && PASS);

let transport = null;
function getTransport() {
  if (!mailConfigured) return null;
  if (!transport) {
    transport = nodemailer.createTransport({
      host: HOST,
      port: PORT,
      secure: PORT === 465,
      auth: { user: USER, pass: PASS },
      pool: true,
      maxConnections: 1,
      connectionTimeout: 12000,
      greetingTimeout: 12000,
      socketTimeout: 20000,
    });
  }
  return transport;
}

/** 启动时自检（不阻塞；失败只记日志） */
export async function verifyMail() {
  const t = getTransport();
  if (!t) {
    console.warn("[mail] 未配置 SMTP_USER / SMTP_PASS，验证码只打印到日志");
    return false;
  }
  try {
    await t.verify();
    console.log(`[mail] SMTP 就绪 ${HOST}:${PORT} as ${USER}`);
    return true;
  } catch (err) {
    console.error("[mail] SMTP 自检失败：", err?.message || err);
    return false;
  }
}

const COPY = {
  register: {
    subject: (code) => `【江湖】邮箱验证码 ${code}`,
    intro: "少侠台鉴：<br>验证此邮箱即可开立江湖名籍，验证码如下——",
    hint: "若非本人操作，请忽略此邮件。",
  },
  reset: {
    subject: (code) => `【江湖】重置密码验证码 ${code}`,
    intro: "少侠台鉴：<br>有人申请重置该邮箱的江湖名籍密码，验证码如下——",
    hint: "若非本人操作，请忽略此邮件，密码不会被更改。",
  },
};

const copyOf = (purpose) => COPY[purpose] || COPY.register;

function html(code, ttlMin, purpose = "register") {
  const c = copyOf(purpose);
  return `<!doctype html>
<html><body style="margin:0;padding:28px 12px;background:#efe9dc;font-family:-apple-system,'PingFang SC','Microsoft YaHei',sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#fbf7ee;border:1px solid #d8cfbc">
    <tr><td style="padding:28px 32px 8px">
      <div style="font-size:20px;letter-spacing:6px;color:#2b2b2b">江 湖</div>
      <div style="margin-top:6px;font-size:12px;letter-spacing:2px;color:#8b8375">低多边形 · 武侠 ARPG</div>
    </td></tr>
    <tr><td style="padding:16px 32px 0">
      <div style="height:1px;background:#e2d9c6"></div>
    </td></tr>
    <tr><td style="padding:20px 32px 0;color:#3a352d;font-size:14px;line-height:1.9">
      ${c.intro}
    </td></tr>
    <tr><td style="padding:18px 32px 6px">
      <div style="font-size:34px;letter-spacing:12px;color:#8f2f37;font-weight:700;font-family:ui-monospace,Consolas,monospace">${code}</div>
    </td></tr>
    <tr><td style="padding:6px 32px 24px;color:#8b8375;font-size:12px;line-height:1.8">
      有效期 ${ttlMin} 分钟，仅可使用一次。<br>
      ${c.hint}
    </td></tr>
    <tr><td style="padding:0 32px 26px">
      <div style="border-top:1px dashed #d8cfbc;padding-top:14px;color:#a39a88;font-size:11px;line-height:1.7">
        此信由系统自动发出，请勿直接回复。
      </div>
    </td></tr>
  </table>
</body></html>`;
}

function text(code, ttlMin, purpose = "register") {
  const head = purpose === "reset" ? "重置密码验证码" : "验证码";
  return `江湖·低多边形\n\n${head}：${code}\n有效期 ${ttlMin} 分钟，仅可使用一次。\n若非本人操作请忽略。`;
}

/**
 * 发送验证码邮件
 * @param {"register"|"reset"} purpose 决定邮件文案与标题
 * @returns {Promise<{delivered:boolean, error?:string}>}
 */
export async function sendCodeMail(to, code, ttlMin, purpose = "register") {
  const t = getTransport();
  if (!t) {
    console.log(`[mail] (未配置 SMTP) ${to} 的验证码：${code}`);
    return { delivered: false, error: "SMTP 未配置" };
  }
  try {
    const info = await t.sendMail({
      from: `"${FROM_NAME}" <${FROM}>`,
      to,
      subject: copyOf(purpose).subject(code),
      text: text(code, ttlMin, purpose),
      html: html(code, ttlMin, purpose),
      headers: { "X-Entity-Ref-ID": `${Date.now()}` },
    });
    console.log(`[mail] 已发送(${purpose}) ${to} id=${info.messageId} resp=${info.response}`);
    return { delivered: true };
  } catch (err) {
    console.error("[mail] 发送失败：", err?.message || err);
    return { delivered: false, error: String(err?.message || err) };
  }
}
