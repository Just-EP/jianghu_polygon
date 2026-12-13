import http from "node:http";
import crypto from "node:crypto";
import { q } from "./db.mjs";
import { mailConfigured, sendCodeMail, verifyMail } from "./mail.mjs";

const PORT = Number(process.env.PORT || 8788);
const HOST = process.env.HOST || "127.0.0.1";
const SESSION_DAYS = 30;
const CODE_TTL_MIN = 10;
const CODE_COOLDOWN_MS = 60 * 1000;
const CODE_HOURLY_MAX = 5;
const CODE_ATTEMPTS_MAX = 5;
const SAVE_MAX_BYTES = 512 * 1024;
const DEV = process.env.NODE_ENV !== "production";
const ALLOW_DEV_CODE = process.env.ALLOW_DEV_CODE === "1";
const DEV_ORIGINS = ["http://127.0.0.1:5173", "http://localhost:5173"];

/* ---------------- 工具 ---------------- */
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
const now = () => Date.now();
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

/** 恒定时间比较两个哈希串，避免用 === 泄露时序信息 */
function sameHash(a, b) {
  const x = Buffer.from(String(a), "utf8");
  const y = Buffer.from(String(b), "utf8");
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function send(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  res.end(payload);
}
const ok = (res, body = {}) => send(res, 200, { ok: true, ...body });
const fail = (res, status, error) => send(res, status, { ok: false, error });

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (tooLarge) return;              // 超限后继续排空，避免直接断连让客户端只看到 reset
      if (size > limit) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (tooLarge) return reject(Object.assign(new Error("payload too large"), { code: "TOO_LARGE" }));
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("bad json"), { code: "BAD_JSON" }));
      }
    });
    req.on("error", reject);
  });
}

/* ---------------- IP 限流（验证码） ---------------- */
const ipHits = new Map(); // ip -> { count, windowStart }
function ipAllowed(ip) {
  const rec = ipHits.get(ip);
  const t = now();
  if (!rec || t - rec.windowStart > 3600_000) {
    ipHits.set(ip, { count: 1, windowStart: t });
    return true;
  }
  if (rec.count >= 20) return false;
  rec.count++;
  return true;
}

/* ---------------- 账号 ---------------- */
function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex");
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString("base64url");
  q.insertSession.run(sha256(token), userId, now(), now() + SESSION_DAYS * 86400_000);
  return token;
}

function authUser(req) {
  const h = req.headers.authorization || "";
  const m = /^Bearer\s+(.+)$/i.exec(h);
  if (!m) return null;
  const row = q.sessionByHash.get(sha256(m[1]));
  if (!row) return null;
  if (row.expires_at < now()) {
    q.dropSession.run(row.token_hash);
    return null;
  }
  const user = q.userById.get(row.user_id);
  if (!user) return null;
  return { user, tokenHash: row.token_hash };
}

function publicUser(row) {
  return { id: row.id, email: row.email, createdAt: row.created_at };
}

/* ---------------- 路由 ---------------- */
async function handle(req, res) {
  const url = new URL(req.url, "http://local");
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = req.method || "GET";
  const ip = (req.headers["x-real-ip"] || req.socket.remoteAddress || "").toString();

  if (method === "OPTIONS") {
    return send(res, 204, {}, {
      "Access-Control-Allow-Origin": req.headers.origin || "*",
      "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type,Authorization",
      "Access-Control-Max-Age": "600",
    });
  }

  if (path === "/api/health") {
    return ok(res, { service: "jianghu-api", mail: mailConfigured, time: now() });
  }

  /* --- 发送验证码（register 注册 / reset 重置密码） --- */
  if (path === "/api/auth/send-code" && method === "POST") {
    const body = await readBody(req, 8 * 1024);
    const email = String(body.email || "").trim().toLowerCase();
    const purpose = body.purpose === "reset" ? "reset" : "register";
    if (!EMAIL_RE.test(email)) return fail(res, 400, "邮箱格式不正确");

    const exists = Boolean(q.userByEmail.get(email));
    if (purpose === "register" && exists) return fail(res, 409, "该邮箱已注册，请直接登录");
    if (purpose === "reset" && !exists) return fail(res, 404, "该邮箱尚未立名籍，请先注册");
    if (!ipAllowed(ip)) return fail(res, 429, "请求过于频繁，请稍后再试");

    const t = now();
    const rec = q.getCode.get(email);
    let windowStart = t;
    let count = 0;
    if (rec) {
      const wait = CODE_COOLDOWN_MS - (t - rec.sent_at);
      if (wait > 0) return fail(res, 429, `请 ${Math.ceil(wait / 1000)} 秒后再获取验证码`);
      const inWindow = t - rec.window_start < 3600_000;
      windowStart = inWindow ? rec.window_start : t;
      count = inWindow ? rec.send_count : 0;
      if (count >= CODE_HOURLY_MAX) {
        return fail(res, 429, "该邮箱获取验证码过于频繁，请一小时后再试");
      }
    }

    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    const salt = crypto.randomBytes(8).toString("hex");
    q.upsertCode.run(email, sha256(code + salt), salt, t + CODE_TTL_MIN * 60_000, t,
      windowStart, count + 1, purpose);
    const r = await sendCodeMail(email, code, CODE_TTL_MIN, purpose);
    if (!r.delivered && !DEV) return fail(res, 502, "验证码邮件发送失败，请稍后重试");
    return ok(res, {
      purpose,
      cooldown: Math.round(CODE_COOLDOWN_MS / 1000),
      ttl: CODE_TTL_MIN * 60,
      delivered: r.delivered,
      ...(ALLOW_DEV_CODE ? { devCode: code } : {}),
    });
  }

  /* --- 注册 --- */
  if (path === "/api/auth/register" && method === "POST") {
    const body = await readBody(req, 16 * 1024);
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const code = String(body.code || "").trim();
    if (!EMAIL_RE.test(email)) return fail(res, 400, "邮箱格式不正确");
    if (password.length < 8) return fail(res, 400, "密码至少 8 位");
    if (password.length > 72) return fail(res, 400, "密码过长");
    if (!/^\d{6}$/.test(code)) return fail(res, 400, "请输入 6 位数字验证码");
    if (q.userByEmail.get(email)) return fail(res, 409, "该邮箱已注册，请直接登录");

    const rec = q.getCode.get(email);
    if (!rec) return fail(res, 400, "请先获取邮箱验证码");
    if (rec.purpose !== "register") return fail(res, 400, "验证码用途不符，请重新获取");
    if (rec.expires_at < now()) {
      q.dropCode.run(email);
      return fail(res, 400, "验证码已过期，请重新获取");
    }
    if (rec.attempts >= CODE_ATTEMPTS_MAX) {
      q.dropCode.run(email);
      return fail(res, 429, "验证码错误次数过多，请重新获取");
    }
    if (!sameHash(sha256(code + rec.salt), rec.code_hash)) {
      q.bumpAttempts.run(email);
      const left = CODE_ATTEMPTS_MAX - (rec.attempts + 1);
      return fail(res, 400, left > 0 ? `验证码不正确，还可尝试 ${left} 次` : "验证码错误次数过多，请重新获取");
    }

    const salt = crypto.randomBytes(16).toString("hex");
    const hash = hashPassword(password, salt);
    const t = now();
    const info = q.insertUser.run(email, hash, salt, t);
    const userId = Number(info.lastInsertRowid);
    q.dropCode.run(email);
    const token = createSession(userId);
    console.log(`[auth] 注册 ${email} id=${userId}`);
    return ok(res, { token, user: publicUser(q.userById.get(userId)) });
  }

  /* --- 登录 --- */
  if (path === "/api/auth/login" && method === "POST") {
    const body = await readBody(req, 8 * 1024);
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!email || !password) return fail(res, 400, "请输入邮箱与密码");
    const user = q.userByEmail.get(email);
    const BAD = "邮箱或密码错误";
    if (!user) {
      // 恒定时间：即使账号不存在也跑一次 scrypt，避免时序枚举
      hashPassword(password, "00000000000000000000000000000000");
      return fail(res, 401, BAD);
    }
    const hash = hashPassword(password, user.pass_salt);
    const a = Buffer.from(hash, "hex");
    const b = Buffer.from(user.pass_hash, "hex");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return fail(res, 401, BAD);
    q.touchLogin.run(now(), user.id);
    const token = createSession(user.id);
    console.log(`[auth] 登录 ${email}`);
    return ok(res, { token, user: publicUser(user) });
  }

  /* --- 重置密码（邮箱验证码） --- */
  if (path === "/api/auth/reset-password" && method === "POST") {
    const body = await readBody(req, 16 * 1024);
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const code = String(body.code || "").trim();
    if (!EMAIL_RE.test(email)) return fail(res, 400, "邮箱格式不正确");
    if (password.length < 8) return fail(res, 400, "密码至少 8 位");
    if (password.length > 72) return fail(res, 400, "密码过长");
    if (!/^\d{6}$/.test(code)) return fail(res, 400, "请输入 6 位数字验证码");

    const user = q.userByEmail.get(email);
    if (!user) return fail(res, 400, "该邮箱尚未注册");

    const rec = q.getCode.get(email);
    if (!rec) return fail(res, 400, "请先获取邮箱验证码");
    if (rec.purpose !== "reset") return fail(res, 400, "验证码用途不符，请重新获取");
    if (rec.expires_at < now()) {
      q.dropCode.run(email);
      return fail(res, 400, "验证码已过期，请重新获取");
    }
    if (rec.attempts >= CODE_ATTEMPTS_MAX) {
      q.dropCode.run(email);
      return fail(res, 429, "验证码错误次数过多，请重新获取");
    }
    if (!sameHash(sha256(code + rec.salt), rec.code_hash)) {
      q.bumpAttempts.run(email);
      const left = CODE_ATTEMPTS_MAX - (rec.attempts + 1);
      return fail(res, 400, left > 0 ? `验证码不正确，还可尝试 ${left} 次` : "验证码错误次数过多，请重新获取");
    }

    const salt = crypto.randomBytes(16).toString("hex");
    q.setPassword.run(hashPassword(password, salt), salt, user.id);
    q.dropCode.run(email);
    // 旧密码签发的一切会话立即失效（含其他设备）
    q.dropUserSessions.run(user.id);
    const token = createSession(user.id);
    q.touchLogin.run(now(), user.id);
    console.log(`[auth] 重置密码 ${email} id=${user.id}`);
    return ok(res, { token, user: publicUser(q.userById.get(user.id)) });
  }

  /* --- 以下均需登录 --- */
  const auth = authUser(req);
  if (!auth) return fail(res, 401, "登录已失效，请重新登录");
  const me = auth.user;

  if (path === "/api/auth/me" && method === "GET") {
    return ok(res, { user: publicUser(me) });
  }

  if (path === "/api/auth/logout" && method === "POST") {
    q.dropSession.run(auth.tokenHash);
    return ok(res);
  }

  if (path === "/api/save" && method === "GET") {
    const row = q.getSave.get(me.id);
    if (!row) return ok(res, { save: null, updatedAt: 0 });
    let save = null;
    try { save = JSON.parse(row.data); } catch { save = null; }
    return ok(res, { save, updatedAt: row.updated_at });
  }

  if (path === "/api/save" && method === "PUT") {
    const body = await readBody(req, SAVE_MAX_BYTES + 4096);
    if (!body || typeof body.save !== "object" || body.save === null) {
      return fail(res, 400, "存档内容缺失");
    }
    const raw = JSON.stringify(body.save);
    if (raw.length > SAVE_MAX_BYTES) return fail(res, 413, "存档过大");
    const t = now();
    q.putSave.run(me.id, raw, t);
    return ok(res, { updatedAt: t });
  }

  if (path === "/api/save" && method === "DELETE") {
    q.dropSave.run(me.id);
    return ok(res);
  }

  return fail(res, 404, "接口不存在");
}

/* ---------------- 启动 ---------------- */
const server = http.createServer((req, res) => {
  const origin = req.headers.origin;
  if (DEV && origin && DEV_ORIGINS.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  handle(req, res).catch((err) => {
    if (err?.code === "TOO_LARGE") return fail(res, 413, "请求体过大");
    if (err?.code === "BAD_JSON") return fail(res, 400, "请求格式错误");
    console.error("[api] 未捕获异常", err);
    if (!res.headersSent) fail(res, 500, "服务器开小差了，请稍后再试");
  });
});

server.listen(PORT, HOST, () => {
  console.log(`[api] listening http://${HOST}:${PORT}  mode=${DEV ? "dev" : "prod"}  db=${process.env.DB_PATH || "./data/jianghu.db"}`);
  verifyMail().catch(() => {});
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    console.log(`[api] ${sig} 退出`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
}
