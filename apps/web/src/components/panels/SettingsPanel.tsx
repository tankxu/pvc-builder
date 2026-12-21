import type { Assembly, FittingStyle } from "@pvc/core";
import { pipes, setClearance, setPipe, setStyle } from "../../model.ts";
import { Field, Panel, Segmented } from "../ui.tsx";

export function SettingsPanel({ assembly, onChange, onClose }: { assembly: Assembly; onChange: (a: Assembly) => void; onClose: () => void }) {
  const pipe = pipes.get(assembly.pipe);
  return (
    <Panel title="管材与接头" onClose={onClose}>
      <Field label="管材">
        <select value={assembly.pipe} onChange={(e) => onChange(setPipe(assembly, e.target.value))}>
          {["TIS 17-2561", "ASTM D1785", "ASTM D2241"].map((std) => (
            <optgroup key={std} label={std}>
              {pipes.list({ standard: std }).map((p) => <option key={p.id} value={p.id}>{p.label} · Ø{p.od}×{p.wall}</option>)}
            </optgroup>
          ))}
        </select>
      </Field>
      <div className="kv">
        <span>外径</span><b>{pipe.od} ± {pipe.odTol} mm</b>
        <span>壁厚</span><b>{pipe.wall} mm</b>
        <span>内径</span><b>{(pipe.od - 2 * pipe.wall).toFixed(1)} mm</b>
      </div>
      <Field label="接头风格">
        <Segmented<FittingStyle>
          value={assembly.fitting.style}
          onChange={(v) => onChange(setStyle(assembly, v))}
          options={[{ value: "round", label: "圆润" }, { value: "angular", label: "棱角" }, { value: "ribbed", label: "加强筋" }]}
        />
      </Field>
      <Field label="承口间隙" hint="直径方向，PETG 建议 0.3，试打后校正">
        <div className="range-row">
          <input type="range" min={0} max={1} step={0.05} value={assembly.fitting.clearance} onChange={(e) => onChange(setClearance(assembly, Number(e.target.value)))} />
          <input type="number" step={0.05} min={0} max={2} value={assembly.fitting.clearance} onChange={(e) => onChange(setClearance(assembly, Number(e.target.value)))} />
          <span className="unit">mm</span>
        </div>
      </Field>
      <div className="kv">
        <span>承口孔径</span><b>Ø{(pipe.od + pipe.odTol + assembly.fitting.clearance).toFixed(2)} mm</b>
        <span>承口深度</span><b>{Math.max(20, 1.2 * pipe.od).toFixed(1)} mm</b>
      </div>
      <p className="hint">改管材或间隙后，所有接头的 STL 会按新尺寸重算。</p>
    </Panel>
  );
}
