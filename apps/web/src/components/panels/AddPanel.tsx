import { FITTING_TYPES, type Assembly, type FittingTypeId } from "@pvc/core";
import { addNode } from "../../model.ts";
import type { Selection } from "../../App.tsx";
import { Panel } from "../ui.tsx";

const GROUPS: { title: string; ids: FittingTypeId[] }[] = [
  { title: "弯头", ids: ["elbow90", "elbow45"] },
  { title: "分支", ids: ["tee", "cross", "coupling"] },
  { title: "角接（搭框架）", ids: ["corner3", "corner4", "corner5"] },
  { title: "收口", ids: ["cap"] },
];

export function AddPanel({ assembly, onChange, onSelect, onClose }: {
  assembly: Assembly; onChange: (a: Assembly) => void; onSelect: (s: Selection) => void; onClose: () => void;
}) {
  return (
    <Panel title="添加接头" onClose={onClose}>
      <p className="hint">接头会放在原点，之后在右侧面板里改位置，或点它的空闲端口往外延伸管子。</p>
      {GROUPS.map((g) => (
        <div key={g.title} className="group">
          <div className="group-title">{g.title}</div>
          <div className="tile-grid">
            {g.ids.map((f) => (
              <button
                key={f}
                type="button"
                className="tile"
                onClick={() => { const r = addNode(assembly, f, [0, 0, 0]); onChange(r.assembly); onSelect({ type: "node", id: r.id }); }}
              >
                <PortGlyph ports={FITTING_TYPES[f].ports} />
                <span>{FITTING_TYPES[f].label}</span>
                <small>{FITTING_TYPES[f].ports.length} 口</small>
              </button>
            ))}
          </div>
        </div>
      ))}
    </Panel>
  );
}

/** 用端口方向画一个小示意图（投影到 XY，Z 用圆点表示） */
function PortGlyph({ ports }: { ports: readonly (readonly [number, number, number])[] }) {
  const c = 16, r = 12;
  return (
    <svg width="36" height="36" viewBox="0 0 32 32" className="glyph" aria-hidden>
      <circle cx={c} cy={c} r="3.2" fill="currentColor" />
      {ports.map((p, i) => {
        if (Math.abs(p[2]) > 0.5) return <circle key={i} cx={c} cy={c} r="6" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray={p[2] > 0 ? undefined : "2 2"} />;
        return <line key={i} x1={c} y1={c} x2={c + p[0] * r} y2={c - p[1] * r} stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" />;
      })}
    </svg>
  );
}
