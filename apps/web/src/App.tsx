import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildBom, resolveAssembly, type Assembly } from "@pvc/core";
import { api, type Billing, type ProjectMeta, type User } from "./api.ts";
import { pipes, starterAssembly } from "./model.ts";
import { useTheme } from "./theme.ts";
import { Scene } from "./components/Scene.tsx";
import { Inspector } from "./components/Inspector.tsx";
import { BomPanel } from "./components/BomPanel.tsx";
import { LoginDialog } from "./components/LoginDialog.tsx";
import { UserMenu } from "./components/UserMenu.tsx";
import { AddPanel } from "./components/panels/AddPanel.tsx";
import { TemplatesPanel } from "./components/panels/TemplatesPanel.tsx";
import { SettingsPanel } from "./components/panels/SettingsPanel.tsx";
import { ProjectsPanel } from "./components/panels/ProjectsPanel.tsx";
import { AiPanel } from "./components/panels/AiPanel.tsx";
import { IconButton, Panel, Segmented, Toasts, toast } from "./components/ui.tsx";
import { IBox, IChevronLeft, IChevronRight, IFolder, IList, IMoon, IPlus, IRedo, ISliders, ISparkles, ISun, IUndo } from "./components/icons.tsx";

export type Selection =
  | { type: "node"; id: string }
  | { type: "segment"; id: string }
  | { type: "port"; node: string; port: number }
  | null;

type Dock = "add" | "templates" | "ai" | "settings" | "projects";
const LS_KEY = "pvc-builder:draft";
const MOBILE_MQ = "(max-width: 820px)";
function useIsMobile(): boolean {
  const [m, setM] = useState(() => typeof matchMedia !== "undefined" && matchMedia(MOBILE_MQ).matches);
  useEffect(() => {
    const mq = matchMedia(MOBILE_MQ);
    const on = () => setM(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return m;
}

function loadDraft(): Assembly {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return JSON.parse(raw) as Assembly;
  } catch { /* ignore */ }
  return starterAssembly();
}

export default function App() {
  const [theme, toggleTheme] = useTheme();
  const isMobile = useIsMobile();
  const [assembly, setAssemblyRaw] = useState<Assembly>(loadDraft);
  const [history, setHistory] = useState<Assembly[]>([]);
  const [future, setFuture] = useState<Assembly[]>([]);
  const [selection, setSelectionRaw] = useState<Selection>(null);
  const [user, setUser] = useState<User | null>(null);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [billing, setBilling] = useState<Billing | null>(null);
  const [projects, setProjects] = useState<ProjectMeta[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [showLogin, setShowLogin] = useState(false);
  const [dock, setDock] = useState<Dock | null>(() => {
    const q = new URLSearchParams(location.search).get("panel");
    return q && ["add", "templates", "ai", "settings", "projects"].includes(q) ? (q as Dock) : null;
  });
  const [rightTab, setRightTab] = useState<"edit" | "bom">(() => (new URLSearchParams(location.search).get("tab") === "edit" ? "edit" : "bom"));
  const [rightOpen, setRightOpen] = useState(() => !(typeof matchMedia !== "undefined" && matchMedia(MOBILE_MQ).matches));

  const setAssembly = useCallback((a: Assembly) => {
    setAssemblyRaw((prev) => { setHistory((h) => [...h.slice(-49), prev]); return a; });
    setFuture([]);
  }, []);
  const setSelection = useCallback((s: Selection) => {
    setSelectionRaw(s);
    if (s) { setRightTab("edit"); setRightOpen(true); if (isMobile) setDock(null); }
  }, [isMobile]);
  const undo = useCallback(() => {
    setHistory((h) => {
      if (!h.length) return h;
      setAssemblyRaw((cur) => { setFuture((f) => [...f, cur]); return h[h.length - 1]; });
      return h.slice(0, -1);
    });
  }, []);
  const redo = useCallback(() => {
    setFuture((f) => {
      if (!f.length) return f;
      setAssemblyRaw((cur) => { setHistory((h) => [...h.slice(-49), cur]); return f[f.length - 1]; });
      return f.slice(0, -1);
    });
  }, []);

  useEffect(() => { try { localStorage.setItem(LS_KEY, JSON.stringify(assembly)); } catch { /* ignore */ } }, [assembly]);

  const refreshProjects = useCallback(async () => {
    try { setProjects((await api.listProjects()).projects); } catch { setProjects([]); }
  }, []);

  /* --- 云端自动保存：已关联云端方案时，改动 1.5 s 后自动 PUT；AI 应用方案且未关联时自动新建 --- */
  type SaveState = "saved" | "dirty" | "saving" | "error";
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const lastSavedRef = useRef<string>("");
  const saveSeqRef = useRef(0);
  const markSaved = useCallback((a: Assembly) => { lastSavedRef.current = JSON.stringify(a); setSaveState("saved"); }, []);
  useEffect(() => {
    if (!user || !projectId) return;
    const json = JSON.stringify(assembly);
    if (json === lastSavedRef.current) return;
    if (assembly.nodes.length === 0 && assembly.segments.length === 0) return; // 空画布不自动覆盖云端，防误删
    setSaveState("dirty");
    const seq = ++saveSeqRef.current;
    const t = setTimeout(async () => {
      setSaveState("saving");
      try {
        await api.updateProject(projectId, assembly.name || "未命名", assembly);
        if (seq !== saveSeqRef.current) return; // 期间又改了，等下一次
        lastSavedRef.current = json;
        setSaveState("saved");
        setProjects((ps) => ps.map((p) => (p.id === projectId ? { ...p, name: assembly.name || "未命名", updated_at: Date.now() } : p)));
      } catch (e) {
        if (seq !== saveSeqRef.current) return;
        setSaveState("error");
        toast(`自动保存失败：${(e as Error).message}`, "error");
      }
    }, 1500);
    return () => clearTimeout(t);
  }, [assembly, user, projectId]);
  const onAiApplied = useCallback(async (a: Assembly) => {
    if (!user || projectId) return; // 已关联：交给上面的自动保存
    try {
      const { project } = await api.createProject(a.name || "未命名", a);
      markSaved(a);
      setProjectId(project.id);
      void refreshProjects();
      toast(`已自动保存到云端「${project.name}」`, "success");
    } catch (e) { toast(`自动保存失败：${(e as Error).message}`, "error"); }
  }, [user, projectId, markSaved, refreshProjects]);
  useEffect(() => {
    api.me().then((r) => { setUser(r.user); setAiEnabled(r.aiEnabled); setBilling(r.billing); if (r.user) void refreshProjects(); }).catch(() => undefined);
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
          setAssembly({ ...assembly, nodes: assembly.nodes.filter((n) => n.id !== id), segments: assembly.segments.filter((s) => !("node" in s.from && s.from.node === id) && !("node" in s.to && s.to.node === id)) });
        }
        setSelectionRaw(null);
      }
      if ((e.metaKey || e.ctrlKey) && (e.key === "z" || e.key === "Z")) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      if ((e.metaKey || e.ctrlKey) && e.key === "y") { e.preventDefault(); redo(); }
      if (e.key === "Escape") { setDock(null); setSelectionRaw(null); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [assembly, selection, setAssembly, undo, redo]);

  const resolved = useMemo(() => resolveAssembly(assembly, pipes), [assembly]);
  const bom = useMemo(() => buildBom(resolved, pipes), [resolved]);

  const openProject = async (id: string) => {
    try {
      const { project } = await api.getProject(id);
      setAssembly(project.assembly);
      markSaved(project.assembly);
      setProjectId(project.id);
      setSelectionRaw(null);
      toast(`已打开「${project.name}」`);
    } catch (e) { toast((e as Error).message, "error"); }
  };
  const logout = async () => {
    await api.logout();
    setUser(null); setProjects([]); setProjectId(null); setBilling(null);
    toast("已退出登录");
  };

  // 手机上两个抽屉都在底部，只留一个
  const toggleDock = (d: Dock) => setDock((cur) => { const next = cur === d ? null : d; if (next && isMobile) setRightOpen(false); return next; });
  const openRight = () => { setRightOpen(true); if (isMobile) setDock(null); };
  const panelProps = { assembly, onChange: setAssembly, onSelect: setSelection, onClose: () => setDock(null) };
  const status = resolved.errors.length ? { cls: "bad", text: `${resolved.errors.length} 个错误` } : resolved.warnings.length ? { cls: "warn", text: `${resolved.warnings.length} 个警告` } : { cls: "ok", text: "方案有效" };

  return (
    <div className="app">
      <div className="canvas">
        <Scene assembly={assembly} resolved={resolved} selection={selection} onSelect={setSelection} theme={theme} compact={isMobile} />
      </div>

      {/* 顶部左：品牌 + 方案名 */}
      <div className="float top-left">
        <div className="brand"><img className="logo" src="/logo.svg" width={22} height={22} alt="" />PVC Builder</div>
        <div className="divider" />
        <input className="title-input" value={assembly.name} onChange={(e) => setAssembly({ ...assembly, name: e.target.value })} aria-label="方案名" />
        {projectId
          ? <span className={`pill save-${saveState}`} title="已关联云端方案，改动会自动保存">{saveState === "saving" ? "保存中…" : saveState === "dirty" ? "待保存" : saveState === "error" ? "保存失败" : "云端 · 已保存"}</span>
          : user && <span className="pill muted" title="未关联云端方案，仅存在本机；AI 应用方案或在「方案」面板保存后会自动同步">本地草稿</span>}
      </div>

      {/* 顶部中：状态 */}
      <div className="float top-center">
        <span className={`dot ${status.cls}`} /> {status.text}
        <span className="dim"> · {assembly.nodes.length} 接头 · {assembly.segments.length} 管 · {(bom.totalCutLength / 1000).toFixed(2)} m</span>
      </div>

      {/* 顶部右：操作 */}
      <div className="float top-right">
        <IconButton label="撤销 (⌘Z)" onClick={undo} disabled={!history.length}><IUndo /></IconButton>
        <IconButton label="重做 (⌘⇧Z)" onClick={redo} disabled={!future.length}><IRedo /></IconButton>
        <IconButton label={theme === "dark" ? "切换到浅色" : "切换到深色"} onClick={toggleTheme}>{theme === "dark" ? <ISun /> : <IMoon />}</IconButton>
        <div className="divider" />
        {user ? (
          <UserMenu user={user} billing={billing} onBilling={setBilling} onLogout={() => void logout()} />
        ) : (
          <button type="button" className="btn primary sm" onClick={() => setShowLogin(true)}>登录</button>
        )}
      </div>

      {/* 左侧 Dock */}
      <nav className="dock" aria-label="工具">
        <IconButton label="添加接头" active={dock === "add"} onClick={() => toggleDock("add")}><IPlus /></IconButton>
        <IconButton label="模板" active={dock === "templates"} onClick={() => toggleDock("templates")}><IBox /></IconButton>
        <IconButton label="AI 自动搭" active={dock === "ai"} onClick={() => toggleDock("ai")} className="ai"><ISparkles /></IconButton>
        <div className="dock-sep" />
        <IconButton label="管材与接头" active={dock === "settings"} onClick={() => toggleDock("settings")}><ISliders /></IconButton>
        <IconButton label="方案" active={dock === "projects"} onClick={() => toggleDock("projects")}><IFolder /></IconButton>
        {isMobile && <IconButton label="编辑 / 物料清单" active={rightOpen} onClick={() => (rightOpen ? setRightOpen(false) : openRight())}><IList /></IconButton>}
      </nav>

      {/* Dock 对应面板 */}
      <div className={`float left-panel ${dock ? "open" : ""}`}>
        {dock === "add" && <AddPanel {...panelProps} />}
        {dock === "templates" && <TemplatesPanel {...panelProps} />}
        {dock === "settings" && <SettingsPanel assembly={assembly} onChange={setAssembly} onClose={() => setDock(null)} />}
        {dock === "projects" && (
          <ProjectsPanel
            {...panelProps}
            user={user}
            projects={projects}
            projectId={projectId}
            onSaved={(p) => { markSaved(assembly); setProjectId(p.id); void refreshProjects(); }}
            onOpen={(id) => void openProject(id)}
            onDeleted={(id) => { if (id === projectId) setProjectId(null); void refreshProjects(); }}
            onNew={() => setProjectId(null)}
            onRequireLogin={() => setShowLogin(true)}
          />
        )}
        {dock === "ai" && <AiPanel {...panelProps} user={user} aiEnabled={aiEnabled} billing={billing} onBilling={setBilling} projectId={projectId} onApplied={(a) => void onAiApplied(a)} onRequireLogin={() => setShowLogin(true)} />}
      </div>

      {/* 右侧：编辑 / 物料清单 */}
      <div className={`float right-panel ${rightOpen ? "open" : ""}`}>
        <Panel
          title={<Segmented value={rightTab} onChange={setRightTab} size="sm" options={[{ value: "edit", label: "编辑" }, { value: "bom", label: `物料清单` }]} />}
          onClose={() => setRightOpen(false)}
        >
          {rightTab === "edit" ? <Inspector assembly={assembly} selection={selection} onChange={setAssembly} onSelect={setSelection} /> : <BomPanel assembly={assembly} bom={bom} />}
        </Panel>
      </div>
      {!rightOpen && !isMobile && (
        <button type="button" className="edge-tab" onClick={openRight} aria-label="打开面板"><IChevronLeft /></button>
      )}
      {rightOpen && <span className="sr-only"><IChevronRight /></span>}

      <Toasts />
      {showLogin && (
        <LoginDialog
          onClose={() => setShowLogin(false)}
          onLogin={(u) => { setUser(u); setShowLogin(false); void refreshProjects(); void api.me().then((r) => { setAiEnabled(r.aiEnabled); setBilling(r.billing); }); toast(`欢迎，${u.email}`, "success"); }}
        />
      )}
    </div>
  );
}
