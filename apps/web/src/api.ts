import type { Assembly } from "@pvc/core";

export interface User { id: string; email: string }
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
  me: () => call<{ user: User | null; aiEnabled: boolean }>("GET", "/api/me"),
  requestCode: (email: string) => call<{ ok: true; sent: boolean; devCode?: string }>("POST", "/api/auth/request", { email }),
  verifyCode: (email: string, code: string) => call<{ ok: true; user: User }>("POST", "/api/auth/verify", { email, code }),
  logout: () => call<{ ok: true }>("POST", "/api/auth/logout"),
  listProjects: () => call<{ projects: ProjectMeta[] }>("GET", "/api/projects"),
  getProject: (id: string) => call<{ project: ProjectMeta & { assembly: Assembly } }>("GET", `/api/projects/${id}`),
  createProject: (name: string, assembly: Assembly) => call<{ project: ProjectMeta }>("POST", "/api/projects", { name, assembly }),
  updateProject: (id: string, name: string, assembly: Assembly) => call<{ project: ProjectMeta }>("PUT", `/api/projects/${id}`, { name, assembly }),
  deleteProject: (id: string) => call<{ ok: true }>("DELETE", `/api/projects/${id}`),
  plan: (prompt: string, pipe: string, style: string) =>
    call<{ assembly: Assembly; problems: string[]; reasoning: string; rounds: number; usage: { input: number; output: number } }>("POST", "/api/plan", { prompt, pipe, style }),
};
