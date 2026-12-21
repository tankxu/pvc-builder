/**
 * 自定义打印零件（铰链、卡扣、脚垫、支架……）的描述格式。
 * 用一组命名基本体 + 布尔运算（扁平列表，便于 LLM 结构化输出）描述，程序用 manifold 渲染成 STL。
 * 单位 mm，零件本地坐标，Z 向上；所有基本体默认以原点为中心。
 */
import { z } from "zod";

const Vec3Schema = z.tuple([z.number(), z.number(), z.number()]);
export const MAX_PART_SIZE_MM = 256; // 常见打印机床尺寸
export const MAX_SHAPES = 48;

export const ShapeSchema = z.object({
  name: z.string().min(1).max(32),
  kind: z.enum(["box", "cylinder", "sphere", "tube", "pipeClamp", "socket", "wedge"]),
  /** box: size[x,y,z]；cylinder: d,h(,d2 锥)；sphere: d；tube: od,id,h；
   *  pipeClamp: width,wall(,gap 开口宽度 → 开口在 +X 侧)，内径自动=管外径+间隙；
   *  socket: depth,wall(,floor 底厚) 管端承口，口朝 +Z；wedge: size[x,y,z] 直角三棱柱（斜面从 +X 顶到 -X 底） */
  params: z.record(z.string(), z.number()).default({}),
  size: Vec3Schema.optional(),
  /** 先绕 X、Y、Z 旋转（度），再平移 */
  rotate: Vec3Schema.default([0, 0, 0]),
  translate: Vec3Schema.default([0, 0, 0]),
});
export type Shape = z.infer<typeof ShapeSchema>;

export const OpSchema = z.object({
  name: z.string().min(1).max(32),
  op: z.enum(["union", "difference", "intersection", "hull"]),
  /** 输入：基本体名或之前的运算名；difference = 第一个减去其余 */
  inputs: z.array(z.string()).min(1).max(24),
  rotate: Vec3Schema.default([0, 0, 0]),
  translate: Vec3Schema.default([0, 0, 0]),
});
export type Op = z.infer<typeof OpSchema>;

export const PartSchema = z.object({
  id: z.string().min(1).max(32),
  name: z.string().min(1).max(40),
  /** 用途、怎么装、和哪根管/哪个接头配合 */
  description: z.string().max(400).default(""),
  qty: z.number().int().min(1).max(200).default(1),
  /** 打印建议：材料、朝向、支撑、后处理 */
  printNotes: z.string().max(300).default(""),
  shapes: z.array(ShapeSchema).min(1).max(MAX_SHAPES),
  ops: z.array(OpSchema).max(MAX_SHAPES).default([]),
  /** 最终实体：某个基本体名或运算名 */
  result: z.string().min(1),
  /** 在装配坐标里的摆放位置（可选；不给只出现在清单里） */
  placement: z.object({ position: Vec3Schema, rotation: Vec3Schema.default([0, 0, 0]) }).optional(),
});
export type Part = z.infer<typeof PartSchema>;
export type PartInput = z.input<typeof PartSchema>;

/** 不渲染也能做的静态检查：引用是否存在、是否成环、尺寸是否离谱 */
export function validatePartStatic(part: Part): string[] {
  const problems: string[] = [];
  const names = new Set<string>();
  for (const s of part.shapes) {
    if (names.has(s.name)) problems.push(`零件 ${part.id}：形状名 ${s.name} 重复`);
    names.add(s.name);
  }
  for (const o of part.ops) {
    for (const i of o.inputs) if (!names.has(i)) problems.push(`零件 ${part.id}：运算 ${o.name} 引用了不存在的 ${i}`);
    if (names.has(o.name)) problems.push(`零件 ${part.id}：运算名 ${o.name} 与已有名字重复`);
    names.add(o.name);
    if (o.op === "difference" && o.inputs.length < 2) problems.push(`零件 ${part.id}：difference ${o.name} 需要至少两个输入`);
  }
  if (!names.has(part.result)) problems.push(`零件 ${part.id}：result ${part.result} 不存在`);
  for (const s of part.shapes) {
    const p = s.params;
    const dims: number[] = [];
    if (s.kind === "box" || s.kind === "wedge") { if (!s.size) problems.push(`零件 ${part.id}：${s.name} 缺 size`); else dims.push(...s.size); }
    if (s.kind === "cylinder") dims.push(p.d ?? 0, p.h ?? 0);
    if (s.kind === "sphere") dims.push(p.d ?? 0);
    if (s.kind === "tube") { dims.push(p.od ?? 0, p.h ?? 0); if ((p.id ?? 0) >= (p.od ?? 0)) problems.push(`零件 ${part.id}：${s.name} 的 id 必须小于 od`); }
    if (s.kind === "pipeClamp") dims.push(p.width ?? 0, p.wall ?? 0);
    if (s.kind === "socket") dims.push(p.depth ?? 0, p.wall ?? 0);
    if (dims.some((d) => !(d > 0))) problems.push(`零件 ${part.id}：${s.name}（${s.kind}）缺少必要参数或参数 ≤ 0`);
    if (dims.some((d) => d > MAX_PART_SIZE_MM)) problems.push(`零件 ${part.id}：${s.name} 尺寸超过 ${MAX_PART_SIZE_MM} mm，打印机放不下`);
  }
  return problems;
}
