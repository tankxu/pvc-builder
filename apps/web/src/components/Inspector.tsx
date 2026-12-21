import { useState } from "react";
import {
  FITTING_TYPES, worldPorts, attachedDirections, isConnected, moveFreeEnd, moveNode, realignNode, setNodeFitting, setSegmentCenterDistance,
  fittingLabel, nodePorts, portAngles,
  type Assembly, type FittingRef, type FittingTypeId,
} from "@pvc/core";
import type { Selection } from "../App.tsx";
import { capFreeEnd, extendFromPort, fittingDims, nodeSpec, removeNode, removeSegment, updateNode, usedPorts } from "../model.ts";
import { Field, Vec3Input, toast } from "./ui.tsx";
import { IPointer, ITrash } from "./icons.tsx";
import { Select } from "./Select.tsx";
import { FITTING_OPTIONS } from "./FittingGlyph.tsx";

const END_OPTIONS = [{ value: "free" as const, label: "自由端（管头）", hint: "不装接头" }, ...FITTING_OPTIONS];
const TYPE_OPTIONS: { value: FittingRef; label: string; hint: string; icon?: React.ReactNode; searchText: string }[] = [
  ...FITTING_OPTIONS,
  { value: "custom", label: "自定义", hint: "按已接管方向", searchText: "自定义 custom" },
];
const fmtDir = (d: readonly number[]) => {
  const names = ["X", "Y", "Z"];
  const i = d.findIndex((v) => Math.abs(v) > 0.9);
  if (i >= 0) return `${d[i] > 0 ? "+" : "−"}${names[i]}`;
  return `(${d.map((v) => v.toFixed(1)).join(", ")})`;
};
const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function Inspector({ assembly, selection, onChange, onSelect }: {
  assembly: Assembly; selection: Selection; onChange: (a: Assembly) => void; onSelect: (s: Selection) => void;
}) {
  const [len, setLen] = useState(300);
  const [endType, setEndType] = useState<FittingTypeId | "free">("elbow90");

  if (!selection) {
    return (
      <div className="empty tall">
        <IPointer />
        <p><b>点击画布里的接头或管子</b>开始编辑。</p>
        <p className="hint">选中接头后，绿色小球是空闲端口，点它可以沿那个方向接一根管。<br />改坐标时相连的结构会跟着走：沿管方向的管改长度，垂直的管带着对端一起动。<br />Delete 删除 · ⌘Z 撤销</p>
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
    const connected = isConnected(assembly, n.id);
    const attached = attachedDirections(assembly, n.id);
    const misaligned = attached.some((d) => !ports.some((p) => Math.abs(p[0] * d[0] + p[1] * d[1] + p[2] * d[2] - 1) < 1e-4));
    return (
      <div className="inspector">
        <div className="insp-head">
          <div><div className="insp-kicker">接头 · {n.id}</div><div className="insp-title">{n.fitting === "custom" ? "自定义接头" : FITTING_TYPES[n.fitting].label}</div></div>
          <button type="button" className="icon-btn danger" title="删除接头及所接管段" onClick={() => { onChange(removeNode(assembly, n.id)); onSelect(null); }}><ITrash /></button>
        </div>
        <Field label="类型" hint={connected ? "会自动选能接上现有管的朝向" : undefined}>
          <Select<FittingRef>
            value={n.fitting}
            options={TYPE_OPTIONS}
            onChange={(f) => { const r = setNodeFitting(assembly, n.id, f); if (r.error) toast(r.error, "error"); else onChange(r.assembly); }}
          />
        </Field>
        {n.fitting === "custom" && (
          <div className="kv">
            <span>端口</span><b>{nodePorts(n).length} 个</b>
            <span>夹角</span><b>{[...new Set(portAngles(nodePorts(n)))].sort((a, b) => a - b).map((x) => `${x}°`).join(" / ") || "—"}</b>
            <span>说明</span><b className="dim" style={{ fontWeight: 400 }}>{fittingLabel("custom", nodePorts(n))}，按实际管方向 3D 打印</b>
          </div>
        )}
        <Field label="位置" hint="mm · 相连结构会跟着动"><Vec3Input value={n.position} onChange={(v) => onChange(moveNode(assembly, n.id, v))} /></Field>
        {connected ? (
          <div className="lock-note">
            <span>{misaligned ? "⚠ 朝向和已接的管对不上" : "朝向由已接的管决定"}</span>
            {misaligned && <button type="button" className="btn sm" onClick={() => { const r = realignNode(assembly, n.id); if (r.error) toast(r.error, "error"); else onChange(r.assembly); }}>重新对齐</button>}
          </div>
        ) : (
          <Field label="旋转" hint="度，依次绕 X、Y、Z"><Vec3Input value={n.rotation} step={90} onChange={(v) => onChange(updateNode(assembly, n.id, { rotation: v }))} /></Field>
        )}
        <div className="field-label">端口</div>
        <div className="ports">
          {ports.map((d, i) => {
            const isUsed = used.has(`${n.id}#${i}`);
            return (
              <button key={i} type="button" className={`port ${port === i ? "on" : ""} ${isUsed ? "used" : ""}`} disabled={isUsed} onClick={() => onSelect({ type: "port", node: n.id, port: i })}>
                <span className="port-dot" /> {i} · {fmtDir(d)} <small>{isUsed ? "已接" : "空闲"}</small>
              </button>
            );
          })}
        </div>
        {port !== null && (
          <div className="card accent">
            <div className="card-title">从端口 {port}（{fmtDir(ports[port])}）接一根管</div>
            <div className="grid-2">
              <Field label="中心距" hint="mm"><input type="number" min={50} step={10} value={len} onChange={(e) => setLen(Number(e.target.value))} /></Field>
              <Field label="末端">
                <Select<FittingTypeId | "free"> value={endType} options={END_OPTIONS} onChange={setEndType} />
              </Field>
            </div>
            <button
              type="button"
              className="btn primary block"
              onClick={() => {
                const r = extendFromPort(assembly, n.id, port, len, endType);
                if (r.error) return toast(r.error, "error");
                onChange(r.assembly);
                onSelect(r.newNodeId ? { type: "node", id: r.newNodeId } : { type: "node", id: n.id });
              }}
            >
              延伸
            </button>
          </div>
        )}
      </div>
    );
  }

  const seg = assembly.segments.find((s) => s.id === selection.id);
  if (!seg) return null;
  const endPos = (e: typeof seg.from) => ("free" in e ? e.free : assembly.nodes.find((x) => x.id === e.node)!.position);
  const center = dist(endPos(seg.from), endPos(seg.to));
  const stopOf = (e: typeof seg.from) => ("free" in e ? 0 : fittingDims(assembly, nodeSpec(assembly.nodes.find((x) => x.id === e.node)!).ports).stop);
  const cut = center - stopOf(seg.from) - stopOf(seg.to);
  return (
    <div className="inspector">
      <div className="insp-head">
        <div><div className="insp-kicker">管段 · {seg.id}</div><div className="insp-title">PVC 管</div></div>
        <button type="button" className="icon-btn danger" title="删除管段" onClick={() => { onChange(removeSegment(assembly, seg.id)); onSelect(null); }}><ITrash /></button>
      </div>
      <div className="grid-2">
        <Field label="中心距" hint="mm · 终点侧跟着动">
          <input type="number" min={50} step={10} value={Math.round(center)} onChange={(e) => onChange(setSegmentCenterDistance(assembly, seg.id, Number(e.target.value)))} />
        </Field>
        <Field label="切割长度" hint="mm">
          <input type="number" value={Math.round(cut)} readOnly />
        </Field>
      </div>
      {(["from", "to"] as const).map((which) => {
        const end = seg[which];
        return (
          <div className="card" key={which}>
            <div className="card-title">{which === "from" ? "起点" : "终点"}</div>
            {"free" in end ? (
              <>
                <Vec3Input value={end.free} onChange={(v) => onChange(moveFreeEnd(assembly, seg.id, which, v))} />
                <Field label="给自由端装接头">
                  <Select<FittingTypeId | "">
                    value=""
                    placeholder="选择接头…"
                    options={FITTING_OPTIONS as { value: FittingTypeId | ""; label: string; hint: string; icon: React.ReactNode; searchText: string }[]}
                    onChange={(f) => { if (!f) return; const r = capFreeEnd(assembly, seg.id, which, f); if (r.error) toast(r.error, "error"); else onChange(r.assembly); }}
                  />
                </Field>
              </>
            ) : (
              <button type="button" className="btn ghost sm" onClick={() => onSelect({ type: "node", id: end.node })}>接头 {end.node} · 端口 {end.port} →</button>
            )}
          </div>
        );
      })}
    </div>
  );
}
