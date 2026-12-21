import type { Env } from "./env.js";
import { HttpError, normalizeEmail, now, parseCookies, randomCode, randomToken, sha256Hex } from "./util.js";

export const SESSION_COOKIE = "pvc_session";
const CODE_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_CODES_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

export interface User {
  id: string;
  email: string;
}

export async function requestCode(env: Env, rawEmail: unknown): Promise<{ sent: boolean; devCode?: string; messageId?: string }> {
  const email = normalizeEmail(rawEmail);
  const t = now();
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM login_codes WHERE email = ? AND created_at > ?")
    .bind(email, t - 60 * 60 * 1000)
    .first<{ n: number }>();
  if ((recent?.n ?? 0) >= MAX_CODES_PER_HOUR) throw new HttpError(429, "验证码请求太频繁，请一小时后再试");

  const code = randomCode();
  await env.DB.prepare("DELETE FROM login_codes WHERE expires_at < ?").bind(t).run();
  await env.DB.prepare("INSERT INTO login_codes (id, email, code_hash, expires_at, attempts, created_at) VALUES (?, ?, ?, ?, 0, ?)")
    .bind(crypto.randomUUID(), email, await sha256Hex(`${email}:${code}`), t + CODE_TTL_MS, t)
    .run();

  if (env.DEV_ECHO_CODE === "1") return { sent: false, devCode: code };

  const text = `你的 ${env.APP_NAME} 登录验证码是：${code}\n\n10 分钟内有效。如果不是你本人操作，忽略这封邮件即可。\n\n${env.APP_ORIGIN}`;
  const html = `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#1b1b1b">
  <h2 style="margin:0 0 12px">${env.APP_NAME} 登录验证码</h2>
  <p style="font-size:32px;letter-spacing:8px;font-weight:700;margin:16px 0;font-family:ui-monospace,Menlo,monospace">${code}</p>
  <p style="color:#555">10 分钟内有效。如果不是你本人操作，忽略这封邮件即可。</p>
  <p style="color:#999;font-size:12px"><a href="${env.APP_ORIGIN}" style="color:#999">${env.APP_ORIGIN}</a></p>
</div>`;
  try {
    const res = await env.EMAIL.send({
      to: email,
      from: { email: env.MAIL_FROM, name: env.MAIL_FROM_NAME },
      subject: `${env.APP_NAME} 登录验证码 ${code}`,
      text,
      html,
    });
    return { sent: true, messageId: res.messageId };
  } catch (e) {
    const code = (e as { code?: string }).code;
    console.error("email send failed", code, e);
    throw new HttpError(502, `验证码邮件发送失败${code ? `（${code}）` : ""}`);
  }
}

export async function verifyCode(env: Env, rawEmail: unknown, rawCode: unknown): Promise<{ user: User; token: string; expiresAt: number }> {
  const email = normalizeEmail(rawEmail);
  const code = String(rawCode ?? "").trim();
  if (!/^\d{6}$/.test(code)) throw new HttpError(400, "验证码是 6 位数字");
  const t = now();
  const row = await env.DB.prepare("SELECT id, code_hash, expires_at, attempts FROM login_codes WHERE email = ? ORDER BY created_at DESC LIMIT 1")
    .bind(email)
    .first<{ id: string; code_hash: string; expires_at: number; attempts: number }>();
  if (!row || row.expires_at < t) throw new HttpError(400, "验证码不存在或已过期，请重新获取");
  if (row.attempts >= MAX_ATTEMPTS) throw new HttpError(429, "尝试次数过多，请重新获取验证码");
  const ok = row.code_hash === (await sha256Hex(`${email}:${code}`));
  if (!ok) {
    await env.DB.prepare("UPDATE login_codes SET attempts = attempts + 1 WHERE id = ?").bind(row.id).run();
    throw new HttpError(400, "验证码不正确");
  }
  await env.DB.prepare("DELETE FROM login_codes WHERE email = ?").bind(email).run();

  let user = await env.DB.prepare("SELECT id, email FROM users WHERE email = ?").bind(email).first<User>();
  if (!user) {
    user = { id: crypto.randomUUID(), email };
    await env.DB.prepare("INSERT INTO users (id, email, created_at, last_login_at) VALUES (?, ?, ?, ?)").bind(user.id, email, t, t).run();
  } else {
    await env.DB.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").bind(t, user.id).run();
  }
  const token = randomToken();
  const expiresAt = t + SESSION_TTL_MS;
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256Hex(token), user.id, expiresAt, t)
    .run();
  return { user, token, expiresAt };
}

export function sessionCookie(token: string, expiresAt: number, origin: string): string {
  const secure = origin.startsWith("https://") ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Expires=${new Date(expiresAt).toUTCString()}${secure}`;
}
export function clearCookie(origin: string): string {
  const secure = origin.startsWith("https://") ? "; Secure" : "";
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

export async function currentUser(env: Env, req: Request): Promise<User | null> {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  const row = await env.DB.prepare(
    "SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?",
  )
    .bind(await sha256Hex(token), now())
    .first<User>();
  return row ?? null;
}

export async function logout(env: Env, req: Request): Promise<void> {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
}

export async function requireUser(env: Env, req: Request): Promise<User> {
  const u = await currentUser(env, req);
  if (!u) throw new HttpError(401, "请先登录");
  return u;
}
