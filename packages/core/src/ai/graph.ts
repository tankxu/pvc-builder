/**
 * 「节点 + 连线」的高层描述 → 完整 Assembly。
 * 规划器（人或 LLM）只需给出节点位置和哪些节点相连，接头类型和旋转由这里自动选：
 * 每个节点的理想端口方向 = 指向各邻居的单位向量，在接头目录里找能提供这组方向的接头 + 立方体旋转。
 */
import { z } from "zod";
import { AssemblySchema, type Assembly, type AssemblyInput, worldPorts } from "../core/assembly.js";
import { FITTING_TYPES, FittingOptionsSchema, FittingTypeIdSchema, MIN_PORT_ANGLE_DEG, portAngles, type FittingTypeId, type Vec3 } from "../core/fittings.js";
import { DEFAULT_PIPE_ID } from "../core/pipes.js";
import { CUBE_ROTATIONS, angleBetween, findCubeRotation, normalize, rotateEuler, sub } from "../core/math.js";

const Vec3Schema = z.tuple([z.number(), z.number(), z.number()]);

export const GraphNodeSchema = z.object({
  id: z.string(),
  position: Vec3Schema,
  /** 可选：指定目录接头类型；不给则自动选，目录里没有就按实际方向生成自定义接头 */
  fitting: FittingTypeIdSchema.optional(),
});
export const GraphSegmentSchema = z.object({
  id: z.string().optional(),
  from: z.string(),
  /** 节点 id，或自由端坐标 */
  to: z.union([z.string(), Vec3Schema]),
});
export const GraphSchema = z.object({
  name: z.string().default("untitled"),
  pipe: z.string().default(DEFAULT_PIPE_ID),
  fitting: FittingOptionsSchema.partial().default({}),
  nodes: z.array(GraphNodeSchema),
  segments: z.array(GraphSegmentSchema),
  notes: z.array(z.string()).default([]),
});
export type Graph = z.infer<typeof GraphSchema>;
export type GraphInput = z.input<typeof GraphSchema>;

/** 找一个旋转，让接头的某个端口朝向 dir（用于「从端口延伸」时给末端接头定向） */
export function rotationWithPortTowards(fitting: FittingTypeId, dir: Vec3): Vec3 | null {
  const d = normalize(dir);
  for (const e of CUBE_ROTATIONS) {
    if (FITTING_TYPES[fitting].ports.some((p) => angleBetween(rotateEuler(p, e), d) < 1e-6)) return e;
  }
  return null;
}

/** 按端口数从少到多排序的候选接头（优先更简单的接头） */
const CANDIDATES = (Object.keys(FITTING_TYPES) as FittingTypeId[]).sort(
  (a, b) => FITTING_TYPES[a].ports.length - FITTING_TYPES[b].ports.length,
);

export interface GraphToAssemblyResult {
  assembly: Assembly;
  /** 自动选型说明 / 无法满足的节点 */
  problems: string[];
}

export function graphToAssembly(input: GraphInput): GraphToAssemblyResult {
  const g = GraphSchema.parse(input);
  const problems: string[] = [];
  const nodeById = new Map(g.nodes.map((n) => [n.id, n]));
  // 每个节点需要的方向（去重）
  const wants = new Map<string, Vec3[]>();
  const addWant = (id: string, dir: Vec3) => {
    const list = wants.get(id) ?? [];
    const d = normalize(dir);
    if (!list.some((x) => angleBetween(x, d) < 1e-6)) list.push(d);
    wants.set(id, list);
  };
  const segs = g.segments.map((s, i) => ({ ...s, id: s.id ?? `s${i + 1}` }));
  for (const s of segs) {
    const a = nodeById.get(s.from);
    if (!a) {
      problems.push(`管段 ${s.id} 的起点 ${s.from} 不存在`);
      continue;
    }
    const toPos = typeof s.to === "string" ? nodeById.get(s.to)?.position : s.to;
    if (!toPos) {
      problems.push(`管段 ${s.id} 的终点 ${String(s.to)} 不存在`);
      continue;
    }
    addWant(a.id, sub(toPos, a.position));
    if (typeof s.to === "string") addWant(s.to, sub(a.position, toPos));
  }

  const nodes: AssemblyInput["nodes"] = [];
  for (const n of g.nodes) {
    const dirs = wants.get(n.id) ?? [];
    if (dirs.length === 0) {
      problems.push(`节点 ${n.id} 没有任何连线，已忽略`);
      continue;
    }
    const candidates = n.fitting ? [n.fitting, ...CANDIDATES.filter((c) => c !== n.fitting)] : CANDIDATES;
    let pick: { fitting: FittingTypeId; rotation: Vec3 } | null = null;
    for (const f of candidates) {
      const local = FITTING_TYPES[f].ports;
      if (local.length !== dirs.length) continue;
      const rot = findCubeRotation(local, dirs);
      if (rot) {
        pick = { fitting: f, rotation: rot };
        break;
      }
    }
    if (!pick) {
      // 目录里没有：按实际方向做一个自定义接头（世界方向即本地端口，旋转为 0）
      const minAngle = Math.min(...portAngles(dirs));
      if (dirs.length > 1 && minAngle < MIN_PORT_ANGLE_DEG) {
        problems.push(`节点 ${n.id} 有两根管夹角只有 ${minAngle}°（至少 ${MIN_PORT_ANGLE_DEG}°），承口会挤在一起，请调整布局`);
        continue;
      }
      nodes.push({ id: n.id, fitting: "custom", ports: dirs.map((d) => d.map((v) => +v.toFixed(6)) as Vec3), position: n.position, rotation: [0, 0, 0] });
      continue;
    }
    if (n.fitting && pick.fitting !== n.fitting) problems.push(`节点 ${n.id} 指定的 ${n.fitting} 不匹配，已改为 ${pick.fitting}`);
    nodes.push({ id: n.id, fitting: pick.fitting, position: n.position, rotation: pick.rotation });
  }

  const asmNodes = nodes.map((n) => ({ ...n, rotation: n.rotation ?? ([0, 0, 0] as Vec3) }));
  const byId = new Map(asmNodes.map((n) => [n.id, n]));
  const portOf = (nodeId: string, dir: Vec3): number | null => {
    const node = byId.get(nodeId);
    if (!node) return null;
    const dirs = worldPorts(node);
    const d = normalize(dir);
    const idx = dirs.findIndex((x) => angleBetween(x, d) < 1e-6);
    return idx >= 0 ? idx : null;
  };
  const segments: AssemblyInput["segments"] = [];
  for (const s of segs) {
    const a = nodeById.get(s.from);
    if (!a) continue;
    const toPos = typeof s.to === "string" ? nodeById.get(s.to)?.position : s.to;
    if (!toPos) continue;
    const pa = portOf(s.from, sub(toPos, a.position));
    if (pa == null) continue;
    if (typeof s.to === "string") {
      const pb = portOf(s.to, sub(a.position, toPos));
      if (pb == null) continue;
      segments.push({ id: s.id, from: { node: s.from, port: pa }, to: { node: s.to, port: pb } });
    } else {
      segments.push({ id: s.id, from: { node: s.from, port: pa }, to: { free: s.to } });
    }
  }
  const assembly = AssemblySchema.parse({ version: 1, name: g.name, pipe: g.pipe, fitting: g.fitting, nodes, segments, notes: g.notes });
  return { assembly, problems };
}
