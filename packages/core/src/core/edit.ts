/**
 * 带约束的编辑操作。核心规则（轴向传播）：
 * 把节点 N 沿某个轴移动 Δ 时——
 *   · 与该轴平行的管：长度变化，对端不动；
 *   · 与该轴垂直的管：必须保持与轴平行，所以对端也要移动 Δ（递归传播）。
 * 这样改框架一个角的高度 = 整个顶面抬起、四条腿一起变长。
 */
import { FITTING_TYPES, type FittingRef, type FittingTypeId, type Vec3 } from "./fittings.js";
import type { Assembly, AssemblyNode, Segment, SegmentEnd } from "./assembly.js";
import { worldPorts } from "./assembly.js";
import { CUBE_ROTATIONS, angleBetween, findCubeRotation, normalize, rotateEuler, sub } from "./math.js";

type EndKey = string; // "node:<id>" | "free:<segId>:<from|to>"

const endKey = (seg: Segment, which: "from" | "to"): EndKey => {
  const e = seg[which];
  return "node" in e ? `node:${e.node}` : `free:${seg.id}:${which}`;
};

function endPosition(a: Assembly, e: SegmentEnd): Vec3 | null {
  if ("free" in e) return e.free;
  return a.nodes.find((n) => n.id === e.node)?.position ?? null;
}

/** 管段方向是否与某个坐标轴平行（允许 1° 误差）；返回该轴下标，否则 -1 */
function segmentAxis(a: Assembly, s: Segment): number {
  const p = endPosition(a, s.from), q = endPosition(a, s.to);
  if (!p || !q) return -1;
  const d = sub(q, p);
  const len = Math.hypot(...d);
  if (len < 1e-6) return -1;
  for (let i = 0; i < 3; i++) if (Math.abs(d[i]) / len > Math.cos((1 * Math.PI) / 180)) return i;
  return -1;
}

/**
 * 移动一个端点（节点或自由端）到新位置，按轴向传播规则带动相连结构。
 * 三个轴分别传播，保证所有管仍与坐标轴平行。
 */
export function moveEnd(a: Assembly, key: EndKey, target: Vec3): Assembly {
  const start = keyPosition(a, key);
  if (!start) return a;
  let cur = a;
  for (let axis = 0; axis < 3; axis++) {
    const delta = target[axis] - start[axis];
    if (Math.abs(delta) < 1e-9) continue;
    cur = translateAlongAxis(cur, key, axis, delta);
  }
  return cur;
}

function keyPosition(a: Assembly, key: EndKey): Vec3 | null {
  if (key.startsWith("node:")) return a.nodes.find((n) => n.id === key.slice(5))?.position ?? null;
  const [, segId, which] = key.split(":");
  const s = a.segments.find((x) => x.id === segId);
  const e = s?.[which as "from" | "to"];
  return e && "free" in e ? e.free : null;
}

function translateAlongAxis(a: Assembly, startKey: EndKey, axis: number, delta: number): Assembly {
  // BFS：收集所有要一起移动的端点
  const moving = new Set<EndKey>([startKey]);
  const queue: EndKey[] = [startKey];
  while (queue.length) {
    const k = queue.shift()!;
    for (const s of a.segments) {
      const kf = endKey(s, "from"), kt = endKey(s, "to");
      if (kf !== k && kt !== k) continue;
      const other = kf === k ? kt : kf;
      if (moving.has(other)) continue;
      const segAxis = segmentAxis(a, s);
      if (segAxis === axis) continue; // 平行：改长度，对端不动
      moving.add(other); // 垂直（或斜的）：带着走
      queue.push(other);
    }
  }
  const shift = (p: Vec3): Vec3 => { const q = [...p] as Vec3; q[axis] = +(q[axis] + delta).toFixed(6); return q; };
  const nodes = a.nodes.map((n) => (moving.has(`node:${n.id}`) ? { ...n, position: shift(n.position) } : n));
  const segments = a.segments.map((s) => {
    let seg = s;
    for (const which of ["from", "to"] as const) {
      const e = seg[which];
      if ("free" in e && moving.has(`free:${s.id}:${which}`)) seg = { ...seg, [which]: { free: shift(e.free) } };
    }
    return seg;
  });
  return { ...a, nodes, segments };
}

export const moveNode = (a: Assembly, id: string, target: Vec3) => moveEnd(a, `node:${id}`, target);
export const moveFreeEnd = (a: Assembly, segId: string, which: "from" | "to", target: Vec3) => moveEnd(a, `free:${segId}:${which}`, target);

/** 改一根管的中心距：沿管的方向移动 `to` 端（及其带动的结构），`from` 端不动 */
export function setSegmentCenterDistance(a: Assembly, segId: string, distance: number): Assembly {
  const s = a.segments.find((x) => x.id === segId);
  if (!s || distance <= 0) return a;
  const p = endPosition(a, s.from), q = endPosition(a, s.to);
  if (!p || !q) return a;
  const d = sub(q, p);
  const len = Math.hypot(...d);
  if (len < 1e-6) return a;
  const dir = normalize(d);
  const target: Vec3 = [p[0] + dir[0] * distance, p[1] + dir[1] * distance, p[2] + dir[2] * distance];
  return moveEnd(a, endKey(s, "to"), target);
}

/** 节点上已接管的世界方向 */
export function attachedDirections(a: Assembly, nodeId: string): Vec3[] {
  const node = a.nodes.find((n) => n.id === nodeId);
  if (!node) return [];
  const dirs: Vec3[] = [];
  for (const s of a.segments) {
    for (const which of ["from", "to"] as const) {
      const e = s[which];
      if (!("node" in e) || e.node !== nodeId) continue;
      const other = endPosition(a, s[which === "from" ? "to" : "from"]);
      if (!other) continue;
      const d = sub(other, node.position);
      if (Math.hypot(...d) > 1e-6) dirs.push(normalize(d));
    }
  }
  return dirs;
}

/** 给定需要朝向的方向集合，找一个旋转让接头的某些端口覆盖它们（端口数可多于需要数） */
export function rotationCovering(fitting: FittingTypeId, dirs: Vec3[]): Vec3 | null {
  const local = FITTING_TYPES[fitting].ports;
  if (dirs.length > local.length) return null;
  if (dirs.length === local.length) return findCubeRotation(local, dirs);
  for (const e of CUBE_ROTATIONS) {
    const got = local.map((p) => rotateEuler(p, e));
    if (dirs.every((d) => got.some((g) => angleBetween(g, d) < 1e-6))) return e;
  }
  return null;
}

/**
 * 改节点的接头类型：自动选一个旋转满足已接的管；如果该类型做不到，返回 error。
 * 端口编号会变，所以同时重写相连管段的 port 下标。
 */
export function setNodeFitting(a: Assembly, nodeId: string, fitting: FittingRef): { assembly: Assembly; error?: string } {
  const node = a.nodes.find((n) => n.id === nodeId);
  if (!node) return { assembly: a, error: "节点不存在" };
  const dirs = attachedDirections(a, nodeId);
  if (fitting === "custom") {
    const ports = dirs.length ? dirs : node.ports ?? worldPorts(node);
    const newNode: AssemblyNode = { ...node, fitting: "custom", ports: ports.map((d) => [...d] as Vec3), rotation: [0, 0, 0] };
    return { assembly: rewirePorts({ ...a, nodes: a.nodes.map((n) => (n.id === nodeId ? newNode : n)) }, nodeId) };
  }
  const rotation = dirs.length ? rotationCovering(fitting, dirs) : node.rotation;
  if (!rotation) return { assembly: a, error: `${FITTING_TYPES[fitting].label} 的端口方向满足不了已接的 ${dirs.length} 根管` };
  const newNode: AssemblyNode = { ...node, fitting, rotation, ports: undefined };
  return { assembly: rewirePorts({ ...a, nodes: a.nodes.map((n) => (n.id === nodeId ? newNode : n)) }, nodeId) };
}

/** 节点朝向错了（或类型变了）时，按已接的管重新对齐并重写端口下标 */
export function realignNode(a: Assembly, nodeId: string): { assembly: Assembly; error?: string } {
  const node = a.nodes.find((n) => n.id === nodeId);
  if (!node) return { assembly: a, error: "节点不存在" };
  const dirs = attachedDirections(a, nodeId);
  if (!dirs.length) return { assembly: a };
  if (node.fitting === "custom") {
    const newNode: AssemblyNode = { ...node, ports: dirs.map((d) => [...d] as Vec3), rotation: [0, 0, 0] };
    return { assembly: rewirePorts({ ...a, nodes: a.nodes.map((n) => (n.id === nodeId ? newNode : n)) }, nodeId) };
  }
  const rotation = rotationCovering(node.fitting, dirs);
  if (!rotation) return { assembly: a, error: `${FITTING_TYPES[node.fitting].label} 的端口方向满足不了已接的 ${dirs.length} 根管` };
  return { assembly: rewirePorts({ ...a, nodes: a.nodes.map((n) => (n.id === nodeId ? { ...n, rotation } : n)) }, nodeId) };
}

/** 按几何方向重新分配该节点上各管段的端口下标 */
function rewirePorts(a: Assembly, nodeId: string): Assembly {
  const node = a.nodes.find((n) => n.id === nodeId)!;
  const ports = worldPorts(node);
  const segments = a.segments.map((s) => {
    let seg = s;
    for (const which of ["from", "to"] as const) {
      const e = seg[which];
      if (!("node" in e) || e.node !== nodeId) continue;
      const other = endPosition(a, seg[which === "from" ? "to" : "from"]);
      if (!other) continue;
      const d = normalize(sub(other, node.position));
      const idx = ports.findIndex((p) => angleBetween(p, d) < 1e-6);
      if (idx >= 0 && idx !== e.port) seg = { ...seg, [which]: { node: nodeId, port: idx } };
    }
    return seg;
  });
  return { ...a, segments };
}

/** 节点是否有管接着 */
export const isConnected = (a: Assembly, nodeId: string) =>
  a.segments.some((s) => ("node" in s.from && s.from.node === nodeId) || ("node" in s.to && s.to.node === nodeId));
