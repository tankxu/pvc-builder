import { z } from "zod";
import { FittingRefSchema, FittingOptionsSchema, computeFittingDims, portsOf, type Vec3 } from "./fittings.js";
import { PipeLibrary } from "./pipes.js";
import { PartSchema } from "./parts.js";
import { add, angleBetween, length, normalize, rotateEuler, scale, sub } from "./math.js";

const Vec3Schema = z.tuple([z.number(), z.number(), z.number()]);

export const NodeSchema = z
  .object({
    id: z.string(),
    fitting: FittingRefSchema,
    /** fitting === "custom" 时的本地端口方向（单位向量，任意角度） */
    ports: z.array(Vec3Schema).min(1).max(8).optional(),
    position: Vec3Schema,
    /** 欧拉角（度），依次绕 X、Y、Z */
    rotation: Vec3Schema.default([0, 0, 0]),
    label: z.string().optional(),
  })
  .refine((n) => n.fitting !== "custom" || (n.ports && n.ports.length > 0), { message: "custom 接头必须给 ports" });
export type AssemblyNode = z.infer<typeof NodeSchema>;

export const SegmentEndSchema = z.union([
  z.object({ node: z.string(), port: z.number().int().nonnegative() }),
  z.object({ free: Vec3Schema }),
]);
export type SegmentEnd = z.infer<typeof SegmentEndSchema>;

export const SegmentSchema = z.object({
  id: z.string(),
  from: SegmentEndSchema,
  to: SegmentEndSchema,
  label: z.string().optional(),
});
export type Segment = z.infer<typeof SegmentSchema>;

export const AssemblySchema = z.object({
  version: z.literal(1),
  name: z.string().default("untitled"),
  pipe: z.string(),
  fitting: FittingOptionsSchema.prefault({}),
  nodes: z.array(NodeSchema),
  segments: z.array(SegmentSchema),
  /** 自定义打印零件（铰链、卡扣、脚垫……） */
  parts: z.array(PartSchema).default([]),
  notes: z.array(z.string()).default([]),
});
export type Assembly = z.infer<typeof AssemblySchema>;
export type AssemblyInput = z.input<typeof AssemblySchema>;

export interface ResolvedPort {
  node: AssemblyNode;
  index: number;
  /** 世界坐标方向（单位向量） */
  direction: Vec3;
  /** 承口口在世界坐标的位置 */
  mouth: Vec3;
  /** 管端（承口底）在世界坐标的位置 */
  stopPoint: Vec3;
}

export interface ResolvedSegment {
  segment: Segment;
  /** 管的切割长度 */
  cutLength: number;
  /** 两端点（节点中心或自由端）的距离 */
  centerDistance: number;
  from: ResolvedPort | { free: Vec3 };
  to: ResolvedPort | { free: Vec3 };
  direction: Vec3;
  warnings: string[];
}

export interface ResolvedAssembly {
  assembly: Assembly;
  segments: ResolvedSegment[];
  warnings: string[];
  errors: string[];
}

export function worldPorts(node: AssemblyNode): Vec3[] {
  return portsOf(node.fitting, node.ports).map((p) => rotateEuler(normalize(p), node.rotation));
}
/** 节点接头的本地端口（目录件或自定义） */
export const nodePorts = (node: AssemblyNode): readonly Vec3[] => portsOf(node.fitting, node.ports);

export function parseAssembly(input: unknown): Assembly {
  return AssemblySchema.parse(input);
}

/**
 * 解算装配：算每根管的切割长度，检查端口方向是否对得上、长度是否为正、端口是否被重复使用。
 */
export function resolveAssembly(asm: Assembly, pipes: PipeLibrary = new PipeLibrary()): ResolvedAssembly {
  const errors: string[] = [];
  const warnings: string[] = [];
  const pipe = pipes.get(asm.pipe);
  const nodes = new Map<string, AssemblyNode>();
  for (const n of asm.nodes) {
    if (nodes.has(n.id)) errors.push(`重复的节点 id: ${n.id}`);
    nodes.set(n.id, n);
  }
  const used = new Set<string>();

  const resolveEnd = (end: SegmentEnd, segId: string): ResolvedPort | { free: Vec3 } | null => {
    if ("free" in end) return { free: end.free };
    const node = nodes.get(end.node);
    if (!node) {
      errors.push(`管段 ${segId} 引用了不存在的节点 ${end.node}`);
      return null;
    }
    const dirs = worldPorts(node);
    if (end.port >= dirs.length) {
      errors.push(`管段 ${segId}: 节点 ${node.id}（${node.fitting}）没有端口 ${end.port}`);
      return null;
    }
    const key = `${node.id}#${end.port}`;
    if (used.has(key)) errors.push(`节点 ${node.id} 的端口 ${end.port} 被多根管段使用`);
    used.add(key);
    const dims = computeFittingDims(pipe, nodePorts(node), asm.fitting);
    const direction = dirs[end.port];
    return {
      node,
      index: end.port,
      direction,
      mouth: add(node.position, scale(direction, dims.portLength)),
      stopPoint: add(node.position, scale(direction, dims.stop)),
    };
  };

  const segments: ResolvedSegment[] = [];
  for (const seg of asm.segments) {
    const a = resolveEnd(seg.from, seg.id);
    const b = resolveEnd(seg.to, seg.id);
    if (!a || !b) continue;
    const segWarnings: string[] = [];
    const pa = "free" in a ? a.free : a.node.position;
    const pb = "free" in b ? b.free : b.node.position;
    const centerDistance = length(sub(pb, pa));
    if (centerDistance < 1e-6) {
      errors.push(`管段 ${seg.id} 两端重合`);
      continue;
    }
    const direction = normalize(sub(pb, pa));
    const stopA = "free" in a ? 0 : length(sub(a.stopPoint, a.node.position));
    const stopB = "free" in b ? 0 : length(sub(b.stopPoint, b.node.position));
    const cutLength = centerDistance - stopA - stopB;
    if (!("free" in a)) {
      const ang = angleBetween(a.direction, direction);
      if (ang > (2 * Math.PI) / 180)
        segWarnings.push(`管段 ${seg.id}: 节点 ${a.node.id} 端口 ${a.index} 朝向与管段方向差 ${(ang * 180 / Math.PI).toFixed(1)}°`);
    }
    if (!("free" in b)) {
      const ang = angleBetween(b.direction, scale(direction, -1));
      if (ang > (2 * Math.PI) / 180)
        segWarnings.push(`管段 ${seg.id}: 节点 ${b.node.id} 端口 ${b.index} 朝向与管段方向差 ${(ang * 180 / Math.PI).toFixed(1)}°`);
    }
    const dims = computeFittingDims(pipe, "coupling", asm.fitting);
    if (cutLength <= 0) errors.push(`管段 ${seg.id} 切割长度为 ${cutLength.toFixed(1)} mm（节点太近）`);
    else if (cutLength < 2 * dims.socketDepth)
      segWarnings.push(`管段 ${seg.id} 只有 ${cutLength.toFixed(1)} mm，短于两个承口深度之和 ${(2 * dims.socketDepth).toFixed(0)} mm`);
    warnings.push(...segWarnings);
    segments.push({ segment: seg, cutLength, centerDistance, from: a, to: b, direction, warnings: segWarnings });
  }
  return { assembly: asm, segments, warnings, errors };
}
