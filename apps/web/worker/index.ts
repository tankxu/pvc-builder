import { PipeLibrary, parseAssembly, resolveAssembly, buildBom } from "@pvc/core";
import type { Env } from "./env.js";
import { HttpError, json, now, readJson } from "./util.js";
import { clearCookie, currentUser, logout, requestCode, requireUser, sessionCookie, verifyCode } from "./auth.js";
import { planWithClaude, summarize } from "./plan.js";

const pipes = new PipeLibrary();
const MAX_ASSEMBLY_BYTES = 512 * 1024;

type Handler = (req: Request, env: Env, params: Record<string, string>) => Promise<Response>;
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
route("GET", "/api/me", async (req, env) => json({ user: await currentUser(env, req), aiEnabled: Boolean(env.ANTHROPIC_API_KEY) }));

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
route("PUT", "/api/projects/:id", async (req, env, p) => {
  const user = await requireUser(env, req);
  const body = await readJson(req);
  const assembly = validateAssembly(body.assembly);
  const name = String(body.name ?? assembly.name ?? "未命名").slice(0, 80);
  const t = now();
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

route("POST", "/api/plan", async (req, env) => {
  const user = await requireUser(env, req);
  const body = await readJson(req);
  const prompt = String(body.prompt ?? "").trim();
  if (prompt.length < 4) throw new HttpError(400, "描述太短");
  if (prompt.length > 4000) throw new HttpError(400, "描述太长（≤4000 字）");
  const pipeId = String(body.pipe ?? pipes.defaultId);
  const style = ["round", "angular", "ribbed"].includes(String(body.style)) ? String(body.style) : "round";
  const t = now();
  try {
    const result = await planWithClaude(env, prompt, pipeId, style);
    await env.DB.prepare("INSERT INTO plan_log (id, user_id, prompt, ok, detail, input_tokens, output_tokens, created_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), user.id, prompt, JSON.stringify({ problems: result.problems, rounds: result.rounds }), result.usage.input, result.usage.output, t)
      .run();
    return json({ ...result, summary: summarize(result.assembly) });
  } catch (e) {
    await env.DB.prepare("INSERT INTO plan_log (id, user_id, prompt, ok, detail, created_at) VALUES (?, ?, ?, 0, ?, ?)")
      .bind(crypto.randomUUID(), user.id, prompt, String((e as Error).message ?? e), t)
      .run();
    throw e;
  }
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
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return new Response(null, { status: 404 });
    try {
      for (const r of routes) {
        if (r.method !== request.method) continue;
        const m = r.pattern.exec(url);
        if (m) {
          const res = await r.handler(request, env, (m.pathname.groups ?? {}) as Record<string, string>);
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
