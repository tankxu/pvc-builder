import { useRef, useState } from "react";
import { parseAssembly, type Assembly } from "@pvc/core";
import { api, type ProjectMeta, type User } from "../../api.ts";
import { emptyAssembly } from "../../model.ts";
import { downloadBytes } from "../../geometry.ts";
import type { Selection } from "../../App.tsx";
import { ConfirmButton, Field, Panel, toast } from "../ui.tsx";
import { IDownload, IFolder, IUpload } from "../icons.tsx";

export function ProjectsPanel({ assembly, onChange, onSelect, user, projects, projectId, onSaved, onOpen, onDeleted, onNew, onRequireLogin, onClose }: {
  assembly: Assembly; onChange: (a: Assembly) => void; onSelect: (s: Selection) => void;
  user: User | null; projects: ProjectMeta[]; projectId: string | null;
  onSaved: (p: ProjectMeta) => void; onOpen: (id: string) => void; onDeleted: (id: string) => void; onNew: () => void; onRequireLogin: () => void; onClose: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const save = async (asNew = false) => {
    if (!user) return onRequireLogin();
    if (projectId && !asNew && assembly.nodes.length === 0 && assembly.segments.length === 0) {
      const cur = projects.find((p) => p.id === projectId);
      if (!window.confirm(`画布是空的，确定用空方案覆盖云端的「${cur?.name ?? "该方案"}」？`)) return;
    }
    setSaving(true);
    try {
      const name = assembly.name || "未命名";
      const p = projectId && !asNew ? (await api.updateProject(projectId, name, assembly)).project : (await api.createProject(name, assembly)).project;
      onSaved({ ...p, created_at: p.created_at ?? Date.now(), updated_at: p.updated_at ?? Date.now() });
      toast(asNew || !projectId ? "已保存为新方案" : "已保存", "success");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setSaving(false);
    }
  };
  const importJson = async (f: File) => {
    try {
      onChange(parseAssembly(JSON.parse(await f.text())));
      onSelect(null);
      onNew();
      toast(`已导入「${f.name}」（未关联云端方案，需要时另存）`, "success");
    } catch (e) {
      toast(`文件不合法：${(e as Error).message.slice(0, 120)}`, "error");
    }
  };

  return (
    <Panel title="方案" onClose={onClose}>
      <Field label="方案名">
        <input value={assembly.name} onChange={(e) => onChange({ ...assembly, name: e.target.value })} />
      </Field>
      {projectId
        ? <p className="hint">已关联云端方案「{projects.find((p) => p.id === projectId)?.name ?? "…"}」，改动会自动保存。「另存」复制成一份新方案，「新建」清空画布并解除关联（原方案不受影响）。</p>
        : user && <p className="hint">当前是本地草稿。「保存到云端」或让 AI 应用一次方案后会自动同步，之后的改动自动保存。</p>}
      <div className="btn-row">
        <button type="button" className="btn primary" disabled={saving} onClick={() => void save(false)}>{projectId ? "立即保存" : "保存到云端"}</button>
        {projectId && <button type="button" className="btn" disabled={saving} onClick={() => void save(true)}>另存</button>}
        <button type="button" className="btn" onClick={() => { onChange(emptyAssembly(assembly.pipe)); onSelect(null); onNew(); toast("已新建空方案（与云端方案解除关联）"); }}>新建</button>
      </div>
      <div className="btn-row">
        <button type="button" className="btn ghost" onClick={() => fileRef.current?.click()}><IUpload /> 导入 JSON</button>
        <button type="button" className="btn ghost" onClick={() => downloadBytes(`${assembly.name || "assembly"}.pvc.json`, JSON.stringify(assembly, null, 2), "application/json")}><IDownload /> 导出 JSON</button>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importJson(f); e.target.value = ""; }} />
      </div>
      {!user ? (
        <div className="empty"><IFolder /><p>登录后可以把方案存到云端，在任何设备打开。</p><button type="button" className="btn primary" onClick={onRequireLogin}>邮箱登录</button></div>
      ) : projects.length === 0 ? (
        <div className="empty"><IFolder /><p>还没有云端方案。</p></div>
      ) : (
        <ul className="list">
          {projects.map((p) => (
            <li key={p.id} className={p.id === projectId ? "active" : ""}>
              <button type="button" className="list-main" onClick={() => onOpen(p.id)}>
                <span className="list-title">{p.name}</span>
                <span className="list-sub">{new Date(p.updated_at).toLocaleString()}</span>
              </button>
              <ConfirmButton className="sm" confirmText="删除？" onConfirm={() => void api.deleteProject(p.id).then(() => { onDeleted(p.id); toast("已删除"); }).catch((e) => toast((e as Error).message, "error"))}>删除</ConfirmButton>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
