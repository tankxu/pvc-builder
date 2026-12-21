import { useEffect, useState } from "react";
import { FITTING_TYPES, worldPorts, type Assembly, type FittingTypeId, type Vec3 } from "@pvc/core";
import type { Selection } from "../App.tsx";
import { capFreeEnd, extendFromPort, removeNode, removeSegment, updateFreeEnd, updateNode, usedPorts } from "../model.ts";

const FITTING_IDS = Object.keys(FITTING_TYPES) as FittingTypeId[];

function Vec3Input({ value, onChange, step = 10 }: { value: Vec3; onChange: (v: Vec3) => void; step?: number }) {
  return (
    <div className="vec3">
      {(["X", "Y", "Z"] as const).map((l, i) => (
        <label key={l}>
          <span>{l}</span>
          <input
            type="number"
            step={step}
            value={value[i]}
            onChange={(e) => {
              const v = [...value] as Vec3;
              v[i] = Number(e.target.value);
              onChange(v);
            }}
          />
        </label>
      ))}
    </div>
  );
}

export function Inspector({ assembly, selection, onChange, onSelect }: {
  assembly: Assembly;
  selection: Selection;
  onChange: (a: Assembly) => void;
  onSelect: (s: Selection) => void;
}) {
  const [len, setLen] = useState(300);
  const [endType, setEndType] = useState<FittingTypeId | "free">("elbow90");
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setErr(null), [selection]);

  if (!selection) {
    return (
      <div className="panel-body muted">
        <p>点击 3D 视图里的接头或管段进行编辑。</p>
        <p>选中接头后，绿色小球是空闲端口，点它可以沿该方向延伸一根管。</p>
        <p>快捷键：Delete 删除选中项。</p>
      </div>
    );
  }

  if (selection.type === "node" || selection.type === "port") {
    const nodeId = selection.type === "node" ? selection.id : selection.node;
    const n = assembly.nodes.find((x) => x.id === nodeId);
    if (!n) return null;
    const used = usedPorts(assembly);
    const ports = worldPorts(n);
    const port = selection.type === "port" ? selection.port : null;
    return (
      <div className="panel-body">
        <h3>{FITTING_TYPES[n.fitting].label} <span className="muted">{n.id}</span></h3>
        <label className="field">
          <span>类型</span>
          <select value={n.fitting} onChange={(e) => onChange(updateNode(assembly, n.id, { fitting: e.target.value as FittingTypeId }))}>
            {FITTING_IDS.map((f) => <option key={f} value={f}>{FITTING_TYPES[f].label}（{FITTING_TYPES[f].ports.length} 口）</option>)}
          </select>
        </label>
        <div className="field"><span>位置 mm</span><Vec3Input value={n.position} onChange={(v) => onChange(updateNode(assembly, n.id, { position: v }))} /></div>
        <div className="field"><span>旋转 °（绕 X→Y→Z）</span><Vec3Input value={n.rotation} step={90} onChange={(v) => onChange(updateNode(assembly, n.id, { rotation: v }))} /></div>
        <h4>端口</h4>
        <ul className="ports">
          {ports.map((d, i) => {
            const isUsed = used.has(`${n.id}#${i}`);
            return (
              <li key={i} className={port === i ? "active" : ""}>
                <button className={`ghost small ${isUsed ? "muted" : ""}`} disabled={isUsed} onClick={() => onSelect({ type: "port", node: n.id, port: i })}>
                  端口 {i} → ({d.map((v) => v.toFixed(0)).join(", ")}) {isUsed ? "已接" : "空闲"}
                </button>
              </li>
            );
          })}
        </ul>
        {port !== null && (
          <div className="extend">
            <h4>从端口 {port} 延伸</h4>
            <label className="field"><span>中心距 mm</span><input type="number" min={50} step={10} value={len} onChange={(e) => setLen(Number(e.target.value))} /></label>
            <label className="field">
              <span>末端</span>
              <select value={endType} onChange={(e) => setEndType(e.target.value as FittingTypeId | "free")}>
                <option value="free">自由端（管头）</option>
                {FITTING_IDS.map((f) => <option key={f} value={f}>{FITTING_TYPES[f].label}</option>)}
              </select>
            </label>
            <button
              onClick={() => {
                const r = extendFromPort(assembly, n.id, port, len, endType);
                if (r.error) setErr(r.error);
                else {
                  onChange(r.assembly);
                  onSelect(r.newNodeId ? { type: "node", id: r.newNodeId } : { type: "node", id: n.id });
                }
              }}
            >
              延伸
            </button>
          </div>
        )}
        {err && <p className="error">{err}</p>}
        <button className="danger ghost small" onClick={() => { onChange(removeNode(assembly, n.id)); onSelect(null); }}>删除接头（连同所接管段）</button>
      </div>
    );
  }

  const seg = assembly.segments.find((s) => s.id === selection.id);
  if (!seg) return null;
  return (
    <div className="panel-body">
      <h3>管段 <span className="muted">{seg.id}</span></h3>
      {(["from", "to"] as const).map((which) => {
        const end = seg[which];
        return (
          <div className="field" key={which}>
            <span>{which === "from" ? "起点" : "终点"}</span>
            {"free" in end ? (
              <>
                <Vec3Input value={end.free} onChange={(v) => onChange(updateFreeEnd(assembly, seg.id, which, v))} />
                <div className="row">
                  <span className="muted small">自由端 → 装接头：</span>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      if (!e.target.value) return;
                      const r = capFreeEnd(assembly, seg.id, which, e.target.value as FittingTypeId);
                      if (r.error) setErr(r.error);
                      else onChange(r.assembly);
                      e.target.value = "";
                    }}
                  >
                    <option value="">选择接头…</option>
                    {FITTING_IDS.map((f) => <option key={f} value={f}>{FITTING_TYPES[f].label}</option>)}
                  </select>
                </div>
              </>
            ) : (
              <button className="ghost small" onClick={() => onSelect({ type: "node", id: end.node })}>接头 {end.node} 端口 {end.port}</button>
            )}
          </div>
        );
      })}
      {err && <p className="error">{err}</p>}
      <button className="danger ghost small" onClick={() => { onChange(removeSegment(assembly, seg.id)); onSelect(null); }}>删除管段</button>
    </div>
  );
}
