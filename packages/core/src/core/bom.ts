import { computeFittingDims, customKey, fittingLabel, portAngles, type FittingDims, type FittingRef, type Vec3 } from "./fittings.js";
import { nodePorts } from "./assembly.js";
import { PipeLibrary, type PipeSpec } from "./pipes.js";
import type { ResolvedAssembly } from "./assembly.js";

export interface CutGroup {
  length: number;
  qty: number;
  segments: string[];
}
export interface FittingLine {
  /** 归并键：目录类型 id，或自定义接头的几何签名 key */
  key: string;
  type: FittingRef;
  /** 本地端口方向（生成几何用） */
  ports: Vec3[];
  /** 端口两两夹角（度） */
  angles: number[];
  label: string;
  qty: number;
  nodes: string[];
  dims: FittingDims;
  /** 建议的 STL 文件名 */
  file: string;
}
export interface StickPlan {
  stickLength: number;
  kerf: number;
  sticks: number[][];
  count: number;
  wasteMm: number;
}
export interface PartLine {
  id: string;
  name: string;
  qty: number;
  description: string;
  printNotes: string;
  file: string;
  placed: boolean;
}
export interface Bom {
  name: string;
  pipe: PipeSpec;
  style: string;
  cuts: CutGroup[];
  totalCutLength: number;
  sticks: StickPlan;
  fittings: FittingLine[];
  parts: PartLine[];
  warnings: string[];
  errors: string[];
}

export interface BomOptions {
  /** 整根管长度，泰标/国标常见 4000；美标常见 10 ft = 3048 或 20 ft */
  stickLength?: number;
  /** 每刀损耗 */
  kerf?: number;
  /** 切割长度取整到此精度（mm） */
  roundTo?: number;
}

export function fittingFileName(pipe: PipeSpec, key: string, style: string): string {
  return `${key}_${pipe.id}_${style}.stl`.replace(/[\/"]/g, "-");
}

/** 首次适应递减装箱：把切割长度塞进整根管 */
export function planSticks(lengths: number[], stickLength: number, kerf: number): StickPlan {
  const sorted = [...lengths].sort((a, b) => b - a);
  const sticks: number[][] = [];
  const remaining: number[] = [];
  for (const L of sorted) {
    if (L > stickLength) throw new Error(`切割长度 ${L} 超过整管长度 ${stickLength}`);
    let placed = false;
    for (let i = 0; i < sticks.length; i++) {
      if (remaining[i] >= L + kerf) {
        sticks[i].push(L);
        remaining[i] -= L + kerf;
        placed = true;
        break;
      }
    }
    if (!placed) {
      sticks.push([L]);
      remaining.push(stickLength - L - kerf);
    }
  }
  const used = sorted.reduce((s, x) => s + x, 0);
  return { stickLength, kerf, sticks, count: sticks.length, wasteMm: sticks.length * stickLength - used };
}

export function buildBom(resolved: ResolvedAssembly, pipes: PipeLibrary = new PipeLibrary(), opts: BomOptions = {}): Bom {
  const asm = resolved.assembly;
  const pipe = pipes.get(asm.pipe);
  const roundTo = opts.roundTo ?? 1;
  const stickLength = opts.stickLength ?? 4000;
  const kerf = opts.kerf ?? 2;

  const cutMap = new Map<number, CutGroup>();
  for (const s of resolved.segments) {
    if (s.cutLength <= 0) continue;
    const L = Math.round(s.cutLength / roundTo) * roundTo;
    const g = cutMap.get(L) ?? { length: L, qty: 0, segments: [] };
    g.qty++;
    g.segments.push(s.segment.id);
    cutMap.set(L, g);
  }
  const cuts = [...cutMap.values()].sort((a, b) => b.length - a.length);
  const allLengths = cuts.flatMap((c) => Array<number>(c.qty).fill(c.length));
  const totalCutLength = allLengths.reduce((s, x) => s + x, 0);

  const fitMap = new Map<string, FittingLine>();
  for (const n of asm.nodes) {
    const ports = [...nodePorts(n)] as Vec3[];
    const key = n.fitting === "custom" ? customKey(ports) : n.fitting;
    const line =
      fitMap.get(key) ??
      {
        key,
        type: n.fitting,
        ports,
        angles: portAngles(ports),
        label: fittingLabel(n.fitting, ports),
        qty: 0,
        nodes: [],
        dims: computeFittingDims(pipe, ports, asm.fitting),
        file: fittingFileName(pipe, key, asm.fitting.style),
      };
    line.qty++;
    line.nodes.push(n.id);
    fitMap.set(key, line);
  }

  return {
    name: asm.name,
    pipe,
    style: asm.fitting.style,
    cuts,
    totalCutLength,
    sticks: allLengths.length ? planSticks(allLengths, stickLength, kerf) : { stickLength, kerf, sticks: [], count: 0, wasteMm: 0 },
    fittings: [...fitMap.values()],
    parts: (asm.parts ?? []).map((p) => ({ id: p.id, name: p.name, qty: p.qty, description: p.description, printNotes: p.printNotes, file: `part_${p.id}.stl`.replace(/[\/"\s]/g, "-"), placed: Boolean(p.placement) })),
    warnings: resolved.warnings,
    errors: resolved.errors,
  };
}

export function formatBom(bom: Bom): string {
  const lines: string[] = [];
  lines.push(`# 物料清单：${bom.name}`);
  lines.push(`管材：${bom.pipe.label}（${bom.pipe.standard}，外径 ${bom.pipe.od} ±${bom.pipe.odTol} mm，壁厚 ${bom.pipe.wall} mm）`);
  lines.push(`接头风格：${bom.style}`);
  lines.push("");
  lines.push("## 切割清单");
  lines.push("| 长度 (mm) | 数量 | 管段 |");
  lines.push("|---:|---:|---|");
  for (const c of bom.cuts) lines.push(`| ${c.length} | ${c.qty} | ${c.segments.join(", ")} |`);
  lines.push(`合计 ${bom.cuts.reduce((s, c) => s + c.qty, 0)} 段，${bom.totalCutLength} mm；按 ${bom.sticks.stickLength} mm 整管需 ${bom.sticks.count} 根（余料 ${bom.sticks.wasteMm} mm）`);
  for (let i = 0; i < bom.sticks.sticks.length; i++) lines.push(`  第 ${i + 1} 根：${bom.sticks.sticks[i].join(" + ")}`);
  lines.push("");
  lines.push("## 接头");
  lines.push("| 接头 | 数量 | 承口孔径 | 承口深度 | 中心到管端 | STL |");
  lines.push("|---|---:|---:|---:|---:|---|");
  for (const f of bom.fittings)
    lines.push(`| ${f.label} (${f.key}) | ${f.qty} | Ø${f.dims.boreDiameter} | ${f.dims.socketDepth} | ${f.dims.stop} | ${f.file} |`);
  if (bom.parts.length) {
    lines.push("");
    lines.push("## 打印零件");
    lines.push("| 零件 | 数量 | 说明 | 打印建议 | STL |");
    lines.push("|---|---:|---|---|---|");
    for (const p of bom.parts) lines.push(`| ${p.name} | ${p.qty} | ${p.description} | ${p.printNotes} | ${p.file} |`);
  }
  if (bom.warnings.length) {
    lines.push("");
    lines.push("## 警告");
    for (const w of bom.warnings) lines.push(`- ${w}`);
  }
  if (bom.errors.length) {
    lines.push("");
    lines.push("## 错误");
    for (const e of bom.errors) lines.push(`- ${e}`);
  }
  return lines.join("\n");
}
