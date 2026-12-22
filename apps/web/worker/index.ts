import { PipeLibrary, parseAssembly, resolveAssembly, buildBom } from "@pvc/core";
import type { Env } from "./env.js";
import { HttpError, json, now, readJson } from "./util.js";
import { clearCookie, currentUser, logout, requestCode, requireUser, sessionCookie, verifyCode } from "./auth.js";
import { assertPlanEnabled, planWithClaudeStream, summarize, type PlanEvent } from "./plan.js";
import { ChatRequestSchema, chatStream, type ChatEvent } from "./chat.js";
import { assertBudget, costUsd, getBilling, isAdmin } from "./billing.js";

const pipes = new PipeLibrary();
const MAX_ASSEMBLY_BYTES = 512 * 1024;

type Handler = (req: Request, env: Env, params: Record<string, string>, ctx: ExecutionContext) => Promise<Response>;
const routes: { method: string; pattern: URLPattern; handler: Handler }[] = [];
const route = (method: string, path: string, handler: Handler) =>
  routes.push({ method, pattern: new URLPattern({ pathname: path }), handler });

route("GET", "/api/health", async () => json({ ok: true, time: now() }));
route("GET", "/api/pipes", async () => json({ pipes: pipes.list(), defaultId: pipes.defaultId }));

route("POST", "/api/auth/request", async (req, env) => {
  const body = await readJson(req);
  const r = await requestCode(env, body.email);
  return json({ ok: true, sent: r.sent, devCode: r.devCode });
});
route("POST", "/api/auth/verify", async (req, env) => {
  const body = await readJson(req);
  const { user, token, expiresAt } = await verifyCode(env, body.email, body.code);
  return json({ ok: true, user }, { headers: { "set-cookie": sessionCookie(token, expiresAt, env.APP_ORIGIN) } });
});
route("POST", "/api/auth/logout", async (req, env) => {
  await logout(env, req);
  return json({ ok: true }, { headers: { "set-cookie": clearCookie(env.APP_ORIGIN) } });
});
route("GET", "/api/me", async (req, env) => {
  const user = await currentUser(env, req);
  return json({ user, aiEnabled: Boolean(env.ANTHROPIC_API_KEY), billing: user ? await getBilling(env, user) : null });
});
route("GET", "/api/billing", async (req, env) => json({ billing: await getBilling(env, await requireUser(env, req)) }));
/** 站长：给用户加额度 / 改套餐 */
route("POST", "/api/admin/credit", async (req, env) => {
  const me = await requireUser(env, req);
  if (!isAdmin(env, me.email)) throw new HttpError(403, "需要站长权限");
  const body = await readJson(req);
  const email = String(body.email ?? "").trim().toLowerCase();
  const credit = Number(body.creditUsd ?? 0);
  const plan = body.plan === "pro" || body.plan === "free" ? body.plan : null;
  if (!email) throw new HttpError(400, "缺少 email");
  const r = await env.DB.prepare("UPDATE users SET credit_usd = credit_usd + ?, plan = COALESCE(?, plan) WHERE email = ?").bind(credit, plan, email).run();
  if (!r.meta.changes) throw new HttpError(404, "没有这个用户（需先登录过一次）");
  const target = await env.DB.prepare("SELECT id, email FROM users WHERE email = ?").bind(email).first<{ id: string; email: string }>();
  return json({ ok: true, billing: await getBilling(env, target!) });
});
/** 站长：用量总览 */
route("GET", "/api/admin/usage", async (req, env) => {
  const me = await requireUser(env, req);
  if (!isAdmin(env, me.email)) throw new HttpError(403, "需要站长权限");
  const rows = await env.DB.prepare(
    "SELECT u.email, u.plan, u.credit_usd, COUNT(l.id) AS calls, COALESCE(SUM(l.cost_usd),0) AS spent_usd, COALESCE(SUM(l.input_tokens),0) AS input_tokens, COALESCE(SUM(l.output_tokens),0) AS output_tokens, MAX(l.created_at) AS last_at FROM users u LEFT JOIN plan_log l ON l.user_id = u.id GROUP BY u.id ORDER BY spent_usd DESC",
  ).all();
  return json({ users: rows.results });
});

route("GET", "/api/projects", async (req, env) => {
  const user = await requireUser(env, req);
  const rows = await env.DB.prepare("SELECT id, name, created_at, updated_at FROM projects WHERE user_id = ? ORDER BY updated_at DESC LIMIT 200")
    .bind(user.id)
    .all();
  return json({ projects: rows.results });
});
route("POST", "/api/projects", async (req, env) => {
  const user = await requireUser(env, req);
  const body = await readJson(req);
  const assembly = validateAssembly(body.assembly);
  const name = String(body.name ?? assembly.name ?? "未命名").slice(0, 80);
  const id = crypto.randomUUID();
  const t = now();
  await env.DB.prepare("INSERT INTO projects (id, user_id, name, assembly_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, user.id, name, JSON.stringify(assembly), t, t)
    .run();
  return json({ project: { id, name, created_at: t, updated_at: t } }, { status: 201 });
});
route("GET", "/api/projects/:id", async (req, env, p) => {
  const user = await requireUser(env, req);
  const row = await env.DB.prepare("SELECT id, name, assembly_json, created_at, updated_at FROM projects WHERE id = ? AND user_id = ?")
    .bind(p.id, user.id)
    .first<{ id: string; name: string; assembly_json: string; created_at: number; updated_at: number }>();
  if (!row) throw new HttpError(404, "项目不存在");
  return json({ project: { ...row, assembly: JSON.parse(row.assembly_json), assembly_json: undefined } });
});
async function snapshotVersion(env: Env, projectId: string, userId: string): Promise<void> {
  // 覆盖前把旧内容存一份，误覆盖可找回；表惰性创建
  const prev = await env.DB.prepare("SELECT name, assembly_json, updated_at FROM projects WHERE id = ? AND user_id = ?").bind(projectId, userId).first<{ name: string; assembly_json: string; updated_at: number }>();
  if (!prev) return;
  // 自动保存很频繁：10 分钟内只留一个检查点，每个方案最多 50 个版本
  try {
    const last = await env.DB.prepare("SELECT created_at FROM project_versions WHERE project_id = ? ORDER BY created_at DESC LIMIT 1").bind(projectId).first<{ created_at: number }>();
    if (last && now() - last.created_at < 10 * 60 * 1000) return;
  } catch { /* 表还没建，继续 */ }
  const insert = () => env.DB.prepare("INSERT INTO project_versions (id, project_id, user_id, name, assembly_json, saved_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(crypto.randomUUID(), projectId, userId, prev.name, prev.assembly_json, prev.updated_at, now()).run();
  try { await insert(); } catch {
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS project_versions (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, user_id TEXT NOT NULL, name TEXT NOT NULL, assembly_json TEXT NOT NULL, saved_at INTEGER NOT NULL, created_at INTEGER NOT NULL)").run();
    await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_project_versions_project ON project_versions(project_id, created_at DESC)").run();
    await insert();
  }
  try {
    await env.DB.prepare("DELETE FROM project_versions WHERE project_id = ? AND id NOT IN (SELECT id FROM project_versions WHERE project_id = ? ORDER BY created_at DESC LIMIT 50)").bind(projectId, projectId).run();
  } catch { /* 清理失败不影响保存 */ }
}
route("GET", "/api/projects/:id/versions", async (req, env, p) => {
  const user = await requireUser(env, req);
  try {
    const rows = await env.DB.prepare("SELECT id, name, saved_at, created_at, length(assembly_json) AS bytes FROM project_versions WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 50").bind(p.id, user.id).all();
    return json({ versions: rows.results });
  } catch { return json({ versions: [] }); }
});
route("GET", "/api/projects/:id/versions/:vid", async (req, env, p) => {
  const user = await requireUser(env, req);
  const row = await env.DB.prepare("SELECT id, name, assembly_json, saved_at FROM project_versions WHERE id = ? AND project_id = ? AND user_id = ?").bind(p.vid, p.id, user.id).first<{ id: string; name: string; assembly_json: string; saved_at: number }>();
  if (!row) throw new HttpError(404, "版本不存在");
  return json({ version: { id: row.id, name: row.name, saved_at: row.saved_at, assembly: JSON.parse(row.assembly_json) } });
});
route("PUT", "/api/projects/:id", async (req, env, p) => {
  const user = await requireUser(env, req);
  const body = await readJson(req);
  const assembly = validateAssembly(body.assembly);
  const name = String(body.name ?? assembly.name ?? "未命名").slice(0, 80);
  const t = now();
  await snapshotVersion(env, p.id, user.id);
  const r = await env.DB.prepare("UPDATE projects SET name = ?, assembly_json = ?, updated_at = ? WHERE id = ? AND user_id = ?")
    .bind(name, JSON.stringify(assembly), t, p.id, user.id)
    .run();
  if (!r.meta.changes) throw new HttpError(404, "项目不存在");
  return json({ project: { id: p.id, name, updated_at: t } });
});
route("DELETE", "/api/projects/:id", async (req, env, p) => {
  const user = await requireUser(env, req);
  await env.DB.prepare("DELETE FROM projects WHERE id = ? AND user_id = ?").bind(p.id, user.id).run();
  return json({ ok: true });
});

route("POST", "/api/bom", async (req) => {
  const body = await readJson(req);
  const assembly = validateAssembly(body.assembly);
  const resolved = resolveAssembly(assembly, pipes);
  return json({ bom: buildBom(resolved, pipes) });
});

route("POST", "/api/plan", async (req, env, _p, ctx) => {
  const user = await requireUser(env, req);
  const body = await readJson(req);
  const prompt = String(body.prompt ?? "").trim();
  if (prompt.length < 4) throw new HttpError(400, "描述太短");
  if (prompt.length > 4000) throw new HttpError(400, "描述太长（≤4000 字）");
  const pipeId = String(body.pipe ?? pipes.defaultId);
  const style = ["round", "angular", "ribbed"].includes(String(body.style)) ? String(body.style) : "round";
  assertPlanEnabled(env, pipeId); // 没配 key 等问题在开流之前就用普通 HTTP 错误返回
  const t = now();

  // SSE：先把响应头交出去，后台继续跑规划并往流里写事件
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const enc = new TextEncoder();
  let closed = false;
  const send = async (e: PlanEvent) => {
    if (closed) return;
    try {
      await writer.write(enc.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
    } catch {
      closed = true; // 客户端断开
    }
  };
  const job = (async () => {
    const heartbeat = setInterval(() => { void writer.write(enc.encode(": ping\n\n")).catch(() => { closed = true; }); }, 15000);
    try {
      const result = await planWithClaudeStream(env, prompt, pipeId, style, send);
      await send({ type: "result", result, summary: summarize(result.assembly) });
      await env.DB.prepare("INSERT INTO plan_log (id, user_id, prompt, ok, detail, input_tokens, output_tokens, created_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?)")
        .bind(crypto.randomUUID(), user.id, prompt, JSON.stringify({ problems: result.problems, rounds: result.rounds }), result.usage.input, result.usage.output, t)
        .run();
    } catch (e) {
      const message = e instanceof HttpError ? e.message : (e as Error).message ?? "规划失败";
      console.error("plan failed", e);
      await send({ type: "error", message });
      await env.DB.prepare("INSERT INTO plan_log (id, user_id, prompt, ok, detail, created_at) VALUES (?, ?, ?, 0, ?, ?)")
        .bind(crypto.randomUUID(), user.id, prompt, message, t)
        .run();
    } finally {
      clearInterval(heartbeat);
      try { await writer.close(); } catch { /* already closed */ }
    }
  })();
  ctx.waitUntil(job);
  return new Response(readable, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
  });
});

route("POST", "/api/chat", async (req, env, _p, ctx) => {
  const user = await requireUser(env, req);
  if (!env.ANTHROPIC_API_KEY) throw new HttpError(503, "AI 未启用：管理员还没有配置 ANTHROPIC_API_KEY");
  await assertBudget(env, user);
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > 30 * 1024 * 1024) throw new HttpError(413, "附件太大（总计 ≤ 30 MB）");
  const parsed = ChatRequestSchema.safeParse(await readJson(req));
  if (!parsed.success) throw new HttpError(400, `请求不合法：${parsed.error.issues[0]?.message ?? ""}`);
  const body = parsed.data;
  const t = now();
  const lastUser = body.messages[body.messages.length - 1];
  const promptText = lastUser.content.filter((c) => c.type === "text").map((c) => (c as { text: string }).text).join("\n").slice(0, 2000);

  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const enc = new TextEncoder();
  let closed = false;
  const send = async (e: ChatEvent) => {
    if (closed) return;
    try { await writer.write(enc.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)); } catch { closed = true; }
  };
  const job = (async () => {
    const heartbeat = setInterval(() => { void writer.write(enc.encode(": ping\n\n")).catch(() => { closed = true; }); }, 15000);
    try {
      const r = await chatStream(env, body, send);
      const cost = costUsd(r.model, r.usage.input, r.usage.output, r.usage.cacheRead);
      const detail = JSON.stringify({ chat: true, plans: r.plans, messages: body.messages.length, model: r.model, costUsd: cost });
      try {
        await env.DB.prepare("INSERT INTO plan_log (id, user_id, prompt, ok, detail, input_tokens, output_tokens, cache_read_tokens, model, cost_usd, created_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)")
          .bind(crypto.randomUUID(), user.id, promptText, detail, r.usage.input, r.usage.output, r.usage.cacheRead, r.model, cost, t)
          .run();
      } catch {
        // 迁移 0002 未执行时退回旧字段
        await env.DB.prepare("INSERT INTO plan_log (id, user_id, prompt, ok, detail, input_tokens, output_tokens, created_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?)")
          .bind(crypto.randomUUID(), user.id, promptText, detail, r.usage.input, r.usage.output, t)
          .run();
      }
      const billing = await getBilling(env, user);
      await send({ type: "done", text: r.text, usage: r.usage, toolRounds: r.plans, costUsd: cost, remainingUsd: billing.remainingUsd });
    } catch (e) {
      const message = e instanceof HttpError ? e.message : (e as Error).message ?? "AI 出错了";
      console.error("chat failed", e);
      await send({ type: "error", message });
      await env.DB.prepare("INSERT INTO plan_log (id, user_id, prompt, ok, detail, created_at) VALUES (?, ?, ?, 0, ?, ?)")
        .bind(crypto.randomUUID(), user.id, promptText, message, t)
        .run();
    } finally {
      clearInterval(heartbeat);
      try { await writer.close(); } catch { /* closed */ }
    }
  })();
  ctx.waitUntil(job);
  return new Response(readable, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
});

function validateAssembly(raw: unknown) {
  if (JSON.stringify(raw ?? "").length > MAX_ASSEMBLY_BYTES) throw new HttpError(413, "装配文件太大");
  try {
    return parseAssembly(raw);
  } catch (e) {
    throw new HttpError(400, `装配文件不合法：${(e as Error).message.slice(0, 300)}`);
  }
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return new Response(null, { status: 404 });
    try {
      for (const r of routes) {
        if (r.method !== request.method) continue;
        const m = r.pattern.exec(url);
        if (m) {
          const res = await r.handler(request, env, (m.pathname.groups ?? {}) as Record<string, string>, ctx);
          res.headers.set("cache-control", "no-store");
          return res;
        }
      }
      return json({ error: "not found" }, { status: 404 });
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, { status: e.status });
      console.error(e);
      return json({ error: "服务器内部错误" }, { status: 500 });
    }
  },
} satisfies ExportedHandler<Env>;
