/** 前端对 Assembly 的纯函数编辑操作 */
import {
  AssemblySchema,
  FITTING_TYPES,
  computeFittingDims,
  customKey,
  nodePorts,
  PipeLibrary,
  worldPorts,
  add,
  scale,
  type Assembly,
  type AssemblyNode,
  type FittingStyle,
  type FittingTypeId,
  type Vec3,
} from "@pvc/core";
import { rotationWithPortTowards, portTowards } from "@pvc/core/ai";

export const pipes = new PipeLibrary();

export function emptyAssembly(pipe = pipes.defaultId): Assembly {
  return AssemblySchema.parse({ version: 1, name: "新方案", pipe, fitting: { style: "round" }, nodes: [], segments: [] });
}

export function starterAssembly(): Assembly {
  return AssemblySchema.parse({
    version: 1,
    name: "示例：弯头 + 两根管",
    pipe: pipes.defaultId,
    fitting: { style: "round" },
    nodes: [{ id: "n1", fitting: "elbow90", position: [0, 0, 0], rotation: [0, 0, 0] }],
    segments: [
      { id: "s1", from: { node: "n1", port: 0 }, to: { free: [300, 0, 0] } },
      { id: "s2", from: { node: "n1", port: 1 }, to: { free: [0, 200, 0] } },
    ],
    notes: [],
  });
}

const nextId = (prefix: string, used: Iterable<string>) => {
  const set = new Set(used);
  for (let i = 1; ; i++) if (!set.has(`${prefix}${i}`)) return `${prefix}${i}`;
};
export const nextNodeId = (a: Assembly) => nextId("n", a.nodes.map((n) => n.id));
export const nextSegmentId = (a: Assembly) => nextId("s", a.segments.map((s) => s.id));

export function usedPorts(a: Assembly): Set<string> {
  const s = new Set<string>();
  for (const seg of a.segments) for (const end of [seg.from, seg.to]) if ("node" in end) s.add(`${end.node}#${end.port}`);
  return s;
}

export function addNode(a: Assembly, fitting: FittingTypeId, position: Vec3, rotation: Vec3 = [0, 0, 0]): { assembly: Assembly; id: string } {
  const id = nextNodeId(a);
  return { assembly: { ...a, nodes: [...a.nodes, { id, fitting, position, rotation }] }, id };
}

export function updateNode(a: Assembly, id: string, patch: Partial<AssemblyNode>): Assembly {
  return { ...a, nodes: a.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) };
}

export function removeNode(a: Assembly, id: string): Assembly {
  return {
    ...a,
    nodes: a.nodes.filter((n) => n.id !== id),
    segments: a.segments.filter((s) => !("node" in s.from && s.from.node === id) && !("node" in s.to && s.to.node === id)),
  };
}

export function removeSegment(a: Assembly, id: string): Assembly {
  return { ...a, segments: a.segments.filter((s) => s.id !== id) };
}

export function updateFreeEnd(a: Assembly, segId: string, which: "from" | "to", free: Vec3): Assembly {
  return { ...a, segments: a.segments.map((s) => (s.id === segId ? { ...s, [which]: { free } } : s)) };
}

/**
 * 从节点的某个端口沿其方向延伸一根管（中心距 length），末端放一个接头或留自由端。
 */
export function extendFromPort(
  a: Assembly,
  nodeId: string,
  port: number,
  length: number,
  end: FittingTypeId | "free",
): { assembly: Assembly; newNodeId?: string; error?: string } {
  const node = a.nodes.find((n) => n.id === nodeId);
  if (!node) return { assembly: a, error: "节点不存在" };
  const dir = worldPorts(node)[port];
  if (!dir) return { assembly: a, error: "端口不存在" };
  if (usedPorts(a).has(`${nodeId}#${port}`)) return { assembly: a, error: "该端口已经接了管" };
  const target = add(node.position, scale(dir, length));
  const segId = nextSegmentId(a);
  if (end === "free") {
    return { assembly: { ...a, segments: [...a.segments, { id: segId, from: { node: nodeId, port }, to: { free: target } }] } };
  }
  const back: Vec3 = [-dir[0], -dir[1], -dir[2]];
  const rotation = rotationWithPortTowards(end, back);
  if (!rotation) return { assembly: a, error: `${FITTING_TYPES[end].label} 没有端口能朝向这个方向` };
  const newId = nextNodeId(a);
  const newNode: AssemblyNode = { id: newId, fitting: end, position: target, rotation };
  const toPort = portTowards(newNode, back);
  return {
    assembly: {
      ...a,
      nodes: [...a.nodes, newNode],
      segments: [...a.segments, { id: segId, from: { node: nodeId, port }, to: { node: newId, port: toPort } }],
    },
    newNodeId: newId,
  };
}

/** 把一根管的自由端换成接头 */
export function capFreeEnd(a: Assembly, segId: string, which: "from" | "to", fitting: FittingTypeId): { assembly: Assembly; error?: string } {
  const seg = a.segments.find((s) => s.id === segId);
  if (!seg) return { assembly: a, error: "管段不存在" };
  const end = seg[which];
  const other = seg[which === "from" ? "to" : "from"];
  if (!("free" in end)) return { assembly: a, error: "不是自由端" };
  const otherPos = "free" in other ? other.free : a.nodes.find((n) => n.id === other.node)!.position;
  const back: Vec3 = [otherPos[0] - end.free[0], otherPos[1] - end.free[1], otherPos[2] - end.free[2]];
  const rotation = rotationWithPortTowards(fitting, back);
  if (!rotation) return { assembly: a, error: "该接头没有端口能朝向这个方向" };
  const newId = nextNodeId(a);
  const newNode: AssemblyNode = { id: newId, fitting, position: end.free, rotation };
  const port = portTowards(newNode, back);
  return {
    assembly: {
      ...a,
      nodes: [...a.nodes, newNode],
      segments: a.segments.map((s) => (s.id === segId ? { ...s, [which]: { node: newId, port } } : s)),
    },
  };
}

export function setStyle(a: Assembly, style: FittingStyle): Assembly {
  return { ...a, fitting: { ...a.fitting, style } };
}
export function setClearance(a: Assembly, clearance: number): Assembly {
  return { ...a, fitting: { ...a.fitting, clearance } };
}
export function setPipe(a: Assembly, pipe: string): Assembly {
  return { ...a, pipe };
}

/** 接头尺寸：传目录类型或端口方向数组 */
export function fittingDims(a: Assembly, spec: FittingTypeId | readonly Vec3[]) {
  return computeFittingDims(pipes.get(a.pipe), spec, a.fitting);
}
/** 节点对应的接头几何 key（目录 id 或自定义签名）+ 端口 */
export function nodeSpec(n: AssemblyNode): { key: string; ports: readonly Vec3[] } {
  const ports = nodePorts(n);
  return { key: n.fitting === "custom" ? customKey(ports) : n.fitting, ports };
}
export function fittingKey(a: Assembly, key: string): string {
  return `${key}|${a.pipe}|${JSON.stringify(a.fitting)}`;
}
