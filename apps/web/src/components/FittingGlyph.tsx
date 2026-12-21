import type { FittingTypeId } from "@pvc/core";
import { FITTING_TYPES } from "@pvc/core";

/** 用端口方向画一个小示意图（投影到 XY，Z 用圆圈表示） */
export function FittingGlyph({ type, size = 22 }: { type: FittingTypeId; size?: number }) {
  const ports = FITTING_TYPES[type].ports;
  const c = 16, r = 12;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <circle cx={c} cy={c} r="3.2" fill="currentColor" />
      {ports.map((p, i) => {
        if (Math.abs(p[2]) > 0.5) return <circle key={i} cx={c} cy={c} r="6" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray={p[2] > 0 ? undefined : "2 2"} />;
        return <line key={i} x1={c} y1={c} x2={c + p[0] * r} y2={c - p[1] * r} stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" />;
      })}
    </svg>
  );
}

export const FITTING_OPTIONS = (Object.keys(FITTING_TYPES) as FittingTypeId[]).map((f) => ({
  value: f,
  label: FITTING_TYPES[f].label,
  hint: `${FITTING_TYPES[f].ports.length} 口`,
  icon: <FittingGlyph type={f} />,
  searchText: FITTING_TYPES[f].label,
}));
