import type { Assembly } from "@pvc/core";

export interface User { id: string; email: string }
export interface Billing { plan: "free" | "pro" | "admin"; spentUsd: number; budgetUsd: number | null; remainingUsd: number | null }
export interface ProjectMeta { id: string; name: string; created_at: number; updated_at: number }

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `${res.status} ${res.statusText}`);
  return data;
}

export const api = {
  me: () => call<{ user: User | null; aiEnabled: boolean; billing: Billing | null }>("GET", "/api/me"),
  billing: () => call<{ billing: Billing }>("GET", "/api/billing"),
  requestCode: (email: string) => call<{ ok: true; sent: boolean; devCode?: string }>("POST", "/api/auth/request", { email }),
  verifyCode: (email: string, code: string) => call<{ ok: true; user: User }>("POST", "/api/auth/verify", { email, code }),
  logout: () => call<{ ok: true }>("POST", "/api/auth/logout"),
  listProjects: () => call<{ projects: ProjectMeta[] }>("GET", "/api/projects"),
  getProject: (id: string) => call<{ project: ProjectMeta & { assembly: Assembly } }>("GET", `/api/projects/${id}`),
  createProject: (name: string, assembly: Assembly) => call<{ project: ProjectMeta }>("POST", "/api/projects", { name, assembly }),
  updateProject: (id: string, name: string, assembly: Assembly) => call<{ project: ProjectMeta }>("PUT", `/api/projects/${id}`, { name, assembly }),
  deleteProject: (id: string) => call<{ ok: true }>("DELETE", `/api/projects/${id}`),
};

export interface PlanResult { assembly: Assembly; problems: string[]; reasoning: string; rounds: number; usage: { input: number; output: number } }
export type PlanEvent =
  | { type: "status"; round: number; stage: string; message: string }
  | { type: "thinking"; round: number; delta: string }
  | { type: "progress"; round: number; chars: number; nodes: number; segments: number }
  | { type: "issues"; round: number; issues: string[] }
  | { type: "result"; result: PlanResult; summary: { nodes: number; segments: number; totalCutLength: number; sticks: number } }
  | { type: "error"; message: string };

/** 流式规划：解析 SSE，逐个事件回调；resolve 于 result，reject 于 error/断流 */
export async function planStream(prompt: string, pipe: string, style: string, onEvent: (e: PlanEvent) => void, signal?: AbortSignal): Promise<PlanResult> {
  const res = await fetch("/api/plan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prompt, pipe, style }),
    credentials: "same-origin",
    signal,
  });
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? `${res.status} ${res.statusText}`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let result: PlanResult | null = null;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const dataLine = chunk.split("\n").find((l) => l.startsWith("data:"));
      if (!dataLine) continue;
      const ev = JSON.parse(dataLine.slice(5)) as PlanEvent;
      onEvent(ev);
      if (ev.type === "result") result = ev.result;
      if (ev.type === "error") throw new Error(ev.message);
    }
  }
  if (!result) throw new Error("连接中断，没有收到结果");
  return result;
}

/* ---------- 会话式 AI ---------- */
export type ChatContent =
  | { type: "text"; text: string }
  | { type: "image"; mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif"; data: string; name?: string }
  | { type: "document"; mediaType: "application/pdf"; data: string; name?: string };
export interface ChatMessage { role: "user" | "assistant"; content: ChatContent[] }
export type ChatEvent =
  | { type: "status"; message: string }
  | { type: "thinking"; delta: string }
  | { type: "text"; delta: string }
  | { type: "progress"; nodes: number; segments: number }
  | { type: "issues"; issues: string[] }
  | { type: "plan"; assembly: Assembly; summary: { nodes: number; segments: number; totalCutLength: number; sticks: number }; problems: string[] }
  | { type: "done"; text: string; usage: { input: number; output: number }; toolRounds: number; costUsd: number; remainingUsd: number | null }
  | { type: "error"; message: string };

export async function chatStream(
  body: { messages: ChatMessage[]; pipe: string; style: string; assembly?: Assembly },
  onEvent: (e: ChatEvent) => void,
  signal?: AbortSignal,
): Promise<Extract<ChatEvent, { type: "done" }>> {
  const res = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin", signal });
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? `${res.status} ${res.statusText}`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let done: Extract<ChatEvent, { type: "done" }> | null = null;
  while (true) {
    const { value, done: end } = await reader.read();
    if (end) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const dataLine = chunk.split("\n").find((l) => l.startsWith("data:"));
      if (!dataLine) continue;
      const ev = JSON.parse(dataLine.slice(5)) as ChatEvent;
      onEvent(ev);
      if (ev.type === "done") done = ev;
      if (ev.type === "error") throw new Error(ev.message);
    }
  }
  if (!done) throw new Error("连接中断，没有收到回复");
  return done;
}
