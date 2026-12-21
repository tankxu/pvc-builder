import { useRef, useState } from "react";
import { FITTING_TYPES, parseAssembly, type Assembly, type FittingStyle, type FittingTypeId } from "@pvc/core";
import { planBoxFrame } from "@pvc/core/ai";
import { api, type ProjectMeta, type User } from "../api.ts";
import { addNode, emptyAssembly, pipes, setClearance, setPipe, setStyle } from "../model.ts";
import type { Selection } from "../App.tsx";

export function Sidebar({ assembly, onChange, onSelect, user, aiEnabled, projects, projectId, onSaved, onOpen, onDeleted, onRequireLogin }: {
  assembly: Assembly;
  onChange: (a: Assembly) => void;
  onSelect: (s: Selection) => void;
  user: User | null;
  aiEnabled: boolean;
  projects: ProjectMeta[];
  projectId: string | null;
  onSaved: (p: ProjectMeta) => void;
  onOpen: (id: string) => void;
  onDeleted: (id: string) => void;
  onRequireLogin: () => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMsg, setAiMsg] = useState<string | null>(null);
  const [box, setBox] = useState({ w: 600, d: 400, h: 800 });
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const runAi = async () => {
    if (!user) return onRequireLogin();
    setAiBusy(true);
    setAiMsg(null);
    try {
      const r = await api.plan(prompt, assembly.pipe, assembly.fitting.style);
      onChange(r.assembly);
      onSelect(null);
      const lines = [r.reasoning, ...(r.problems.length ? ["未完全解决的问题：", ...r.problems.map((p) => `· ${p}`)] : [])];
      setAiMsg(`${lines.join("\n")}\n（${r.rounds} 轮，${r.usage.input + r.usage.output} tokens）`);
    } catch (e) {
      setAiMsg((e as Error).message);
    } finally {
      setAiBusy(false);
    }
  };

  const save = async (asNew = false) => {
    if (!user) return onRequireLogin();
    setSaving(true);
    try {
      const name = assembly.name || "未命名";
      const p = projectId && !asNew ? (await api.updateProject(projectId, name, assembly)).project : (await api.createProject(name, assembly)).project;
      onSaved({ ...p, created_at: p.created_at ?? Date.now(), updated_at: p.updated_at ?? Date.now() });
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const importJson = async (f: File) => {
    try {
      onChange(parseAssembly(JSON.parse(await f.text())));
      onSelect(null);
    } catch (e) {
      alert(`文件不合法：${(e as Error).message}`);
    }
  };

  return (
    <div className="panel-body">
      <section>
        <label className="field">
          <span>方案名</span>
          <input value={assembly.name} onChange={(e) => onChange({ ...assembly, name: e.target.value })} />
        </label>
        <div className="row">
          <button disabled={saving} onClick={() => void save(false)}>{projectId ? "保存" : "保存到云端"}</button>
          {projectId && <button className="ghost" disabled={saving} onClick={() => void save(true)}>另存</button>}
          <button className="ghost" onClick={() => { onChange(emptyAssembly(assembly.pipe)); onSelect(null); }}>新建</button>
          <button className="ghost" onClick={() => fileRef.current?.click()}>导入 JSON</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => e.target.files?.[0] && void importJson(e.target.files[0])} />
        </div>
        {user && projects.length > 0 && (
          <ul className="projects">
            {projects.map((p) => (
              <li key={p.id} className={p.id === projectId ? "active" : ""}>
                <button className="ghost small" onClick={() => onOpen(p.id)}>{p.name}</button>
                <span className="muted small">{new Date(p.updated_at).toLocaleDateString()}</span>
                <button className="ghost small danger" title="删除" onClick={() => { if (confirm(`删除「${p.name}」？`)) void api.deleteProject(p.id).then(() => onDeleted(p.id)); }}>✕</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3>管材与接头</h3>
        <label className="field">
          <span>管材</span>
          <select value={assembly.pipe} onChange={(e) => onChange(setPipe(assembly, e.target.value))}>
            {["TIS 17-2561", "ASTM D1785", "ASTM D2241"].map((std) => (
              <optgroup key={std} label={std}>
                {pipes.list({ standard: std }).map((p) => <option key={p.id} value={p.id}>{p.label} · Ø{p.od}×{p.wall}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="field">
          <span>接头风格</span>
          <select value={assembly.fitting.style} onChange={(e) => onChange(setStyle(assembly, e.target.value as FittingStyle))}>
            <option value="round">圆润</option>
            <option value="angular">棱角</option>
            <option value="ribbed">加强筋</option>
          </select>
        </label>
        <label className="field">
          <span>承口间隙 mm（试打后校正）</span>
          <input type="number" step={0.05} min={0} max={2} value={assembly.fitting.clearance} onChange={(e) => onChange(setClearance(assembly, Number(e.target.value)))} />
        </label>
      </section>

      <section>
        <h3>添加</h3>
        <div className="row wrap">
          {(Object.keys(FITTING_TYPES) as FittingTypeId[]).map((f) => (
            <button key={f} className="ghost small" onClick={() => { const r = addNode(assembly, f, [0, 0, 0]); onChange(r.assembly); onSelect({ type: "node", id: r.id }); }}>
              + {FITTING_TYPES[f].label}
            </button>
          ))}
        </div>
        <h4>模板：立方框架（轴线尺寸 mm）</h4>
        <div className="vec3">
          <label><span>宽</span><input type="number" step={50} value={box.w} onChange={(e) => setBox({ ...box, w: Number(e.target.value) })} /></label>
          <label><span>深</span><input type="number" step={50} value={box.d} onChange={(e) => setBox({ ...box, d: Number(e.target.value) })} /></label>
          <label><span>高</span><input type="number" step={50} value={box.h} onChange={(e) => setBox({ ...box, h: Number(e.target.value) })} /></label>
        </div>
        <button className="ghost" onClick={() => { onChange(planBoxFrame({ width: box.w, depth: box.d, height: box.h }, assembly.pipe, assembly.fitting, `框架 ${box.w}×${box.d}×${box.h}`)); onSelect(null); }}>生成框架</button>
      </section>

      <section>
        <h3>AI 自动搭 {!aiEnabled && <span className="muted small">（未配置 API Key）</span>}</h3>
        <textarea
          rows={4}
          placeholder="例：一个 1.2 m 长、60 cm 宽、75 cm 高的工作台，下面加一层置物架，离地 20 cm"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <button disabled={aiBusy || prompt.trim().length < 4 || !aiEnabled} onClick={() => void runAi()}>{aiBusy ? "Claude 正在设计…" : user ? "生成方案" : "登录后生成"}</button>
        {aiMsg && <pre className="notice">{aiMsg}</pre>}
      </section>
    </div>
  );
}
