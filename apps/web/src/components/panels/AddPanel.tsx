import { FITTING_TYPES, type Assembly, type FittingTypeId } from "@pvc/core";
import { addNode } from "../../model.ts";
import type { Selection } from "../../App.tsx";
import { Panel } from "../ui.tsx";
import { FittingGlyph } from "../FittingGlyph.tsx";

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
                <span className="glyph"><FittingGlyph type={f} size={36} /></span>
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

