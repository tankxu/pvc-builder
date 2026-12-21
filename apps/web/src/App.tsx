import { useCallback, useEffect, useMemo, useState } from "react";
import { buildBom, resolveAssembly, type Assembly } from "@pvc/core";
import { api, type ProjectMeta, type User } from "./api.ts";
import { pipes, starterAssembly } from "./model.ts";
import { Scene } from "./components/Scene.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { Inspector } from "./components/Inspector.tsx";
import { BomPanel } from "./components/BomPanel.tsx";
import { LoginDialog } from "./components/LoginDialog.tsx";

export type Selection =
  | { type: "node"; id: string }
  | { type: "segment"; id: string }
  | { type: "port"; node: string; port: number }
  | null;

const LS_KEY = "pvc-builder:draft";

function loadDraft(): Assembly {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return JSON.parse(raw) as Assembly;
  } catch { /* ignore */ }
  return starterAssembly();
}

export default function App() {
  const [assembly, setAssemblyRaw] = useState<Assembly>(loadDraft);
  const [history, setHistory] = useState<Assembly[]>([]);
  const [selection, setSelection] = useState<Selection>(null);
  const [user, setUser] = useState<User | null>(null);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [projects, setProjects] = useState<ProjectMeta[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [showLogin, setShowLogin] = useState(false);
  const [tab, setTab] = useState<"inspector" | "bom">("inspector");

  const setAssembly = useCallback((a: Assembly) => {
    setAssemblyRaw((prev) => {
      setHistory((h) => [...h.slice(-49), prev]);
      return a;
    });
  }, []);
  const undo = () => {
    setHistory((h) => {
      if (!h.length) return h;
      setAssemblyRaw(h[h.length - 1]);
      return h.slice(0, -1);
    });
  };

  useEffect(() => {
    try { localStorage.setItem(LS_KEY, JSON.stringify(assembly)); } catch { /* ignore */ }
  }, [assembly]);

  const refreshProjects = useCallback(async () => {
    try { setProjects((await api.listProjects()).projects); } catch { setProjects([]); }
  }, []);

  useEffect(() => {
    api.me().then((r) => {
      setUser(r.user);
      setAiEnabled(r.aiEnabled);
      if (r.user) void refreshProjects();
    }).catch(() => undefined);
  }, [refreshProjects]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if ((e.key === "Delete" || e.key === "Backspace") && selection) {
        e.preventDefault();
        if (selection.type === "segment") setAssembly({ ...assembly, segments: assembly.segments.filter((s) => s.id !== selection.id) });
        else {
          const id = selection.type === "node" ? selection.id : selection.node;
          setAssembly({
            ...assembly,
            nodes: assembly.nodes.filter((n) => n.id !== id),
            segments: assembly.segments.filter((s) => !("node" in s.from && s.from.node === id) && !("node" in s.to && s.to.node === id)),
          });
        }
        setSelection(null);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "z") { e.preventDefault(); undo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const resolved = useMemo(() => resolveAssembly(assembly, pipes), [assembly]);
  const bom = useMemo(() => buildBom(resolved, pipes), [resolved]);

  const openProject = async (id: string) => {
    try {
      const { project } = await api.getProject(id);
      setAssembly(project.assembly);
      setProjectId(project.id);
      setSelection(null);
    } catch (e) {
      alert((e as Error).message);
    }
  };

  return (
    <div className="app">
      <header>
        <div className="brand">PVC Builder <span className="muted small">参数化 PVC 管结构搭建</span></div>
        <div className="status small">
          {resolved.errors.length > 0 ? <span className="error">✕ {resolved.errors.length} 个错误</span> : resolved.warnings.length > 0 ? <span className="warn">⚠ {resolved.warnings.length} 个警告</span> : <span className="ok">✓ 方案有效</span>}
          <span className="muted"> · {assembly.nodes.length} 接头 / {assembly.segments.length} 管 / {bom.totalCutLength} mm</span>
        </div>
        <div className="row">
          <button className="ghost small" disabled={!history.length} onClick={undo}>撤销</button>
          {user ? (
            <>
              <span className="small muted">{user.email}</span>
              <button className="ghost small" onClick={() => void api.logout().then(() => { setUser(null); setProjects([]); setProjectId(null); })}>退出</button>
            </>
          ) : (
            <button className="small" onClick={() => setShowLogin(true)}>邮箱登录</button>
          )}
        </div>
      </header>
      <aside className="left">
        <Sidebar
          assembly={assembly}
          onChange={setAssembly}
          onSelect={setSelection}
          user={user}
          aiEnabled={aiEnabled}
          projects={projects}
          projectId={projectId}
          onSaved={(p) => { setProjectId(p.id); void refreshProjects(); }}
          onOpen={(id) => void openProject(id)}
          onDeleted={(id) => { if (id === projectId) setProjectId(null); void refreshProjects(); }}
          onRequireLogin={() => setShowLogin(true)}
        />
      </aside>
      <main>
        <Scene assembly={assembly} resolved={resolved} selection={selection} onSelect={setSelection} />
      </main>
      <aside className="right">
        <div className="tabs">
          <button className={tab === "inspector" ? "active" : ""} onClick={() => setTab("inspector")}>编辑</button>
          <button className={tab === "bom" ? "active" : ""} onClick={() => setTab("bom")}>物料清单</button>
        </div>
        {tab === "inspector" ? (
          <Inspector assembly={assembly} selection={selection} onChange={setAssembly} onSelect={(s) => { setSelection(s); }} />
        ) : (
          <BomPanel assembly={assembly} bom={bom} />
        )}
      </aside>
      {showLogin && (
        <LoginDialog
          onClose={() => setShowLogin(false)}
          onLogin={(u) => { setUser(u); setShowLogin(false); void refreshProjects(); void api.me().then((r) => setAiEnabled(r.aiEnabled)); }}
        />
      )}
    </div>
  );
}
