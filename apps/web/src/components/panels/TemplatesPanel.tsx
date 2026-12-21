import { useState } from "react";
import type { Assembly } from "@pvc/core";
import { planBoxFrame } from "@pvc/core/ai";
import type { Selection } from "../../App.tsx";
import { Field, Panel, toast } from "../ui.tsx";

export function TemplatesPanel({ assembly, onChange, onSelect, onClose }: {
  assembly: Assembly; onChange: (a: Assembly) => void; onSelect: (s: Selection) => void; onClose: () => void;
}) {
  const [box, setBox] = useState({ w: 600, d: 400, h: 800 });
  return (
    <Panel title="模板" onClose={onClose}>
      <div className="card">
        <div className="card-title">立方框架</div>
        <p className="hint">8 个三向角 + 12 根管。尺寸是管轴线之间的距离（mm）。</p>
        <div className="grid-3">
          <Field label="宽 X"><input type="number" step={50} value={box.w} onChange={(e) => setBox({ ...box, w: Number(e.target.value) })} /></Field>
          <Field label="深 Y"><input type="number" step={50} value={box.d} onChange={(e) => setBox({ ...box, d: Number(e.target.value) })} /></Field>
          <Field label="高 Z"><input type="number" step={50} value={box.h} onChange={(e) => setBox({ ...box, h: Number(e.target.value) })} /></Field>
        </div>
        <button
          type="button"
          className="btn primary block"
          onClick={() => {
            onChange(planBoxFrame({ width: box.w, depth: box.d, height: box.h }, assembly.pipe, assembly.fitting, `框架 ${box.w}×${box.d}×${box.h}`));
            onSelect(null);
            toast("已生成立方框架", "success");
            onClose();
          }}
        >
          生成框架
        </button>
      </div>
      <p className="hint">更多模板（桌子、置物架、吸水台）会陆续加入；现在也可以用 AI 自动搭直接描述。</p>
    </Panel>
  );
}
