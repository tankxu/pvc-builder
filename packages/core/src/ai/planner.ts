/**
 * AI 自动搭的接口。输入自然语言 / 结构参数 / 草图 → 输出 Assembly（节点 + 管段 + 接头选型）。
 * v0：规则生成器（纯函数，可测）。v1：Claude API tool use 输出同一 schema，再用 resolveAssembly 校验回灌。
 */
import { z } from "zod";
import { AssemblySchema, type Assembly, type AssemblyInput, worldPorts } from "../core/assembly.js";
import { FittingOptionsSchema, FITTING_TYPES, type FittingTypeId, type Vec3 } from "../core/fittings.js";
import { DEFAULT_PIPE_ID } from "../core/pipes.js";
import { angleBetween, findCubeRotation } from "../core/math.js";

export const BoxFrameParamsSchema = z.object({
  /** 轴线间距（mm）：X 向宽、Y 向深、Z 向高 */
  width: z.number().positive(),
  depth: z.number().positive(),
  height: z.number().positive(),
});

export const PlanRequestSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("text"),
    prompt: z.string(),
    pipe: z.string().optional(),
    fitting: FittingOptionsSchema.partial().optional(),
  }),
  z.object({
    kind: z.literal("structure"),
    template: z.literal("box-frame"),
    params: BoxFrameParamsSchema,
    pipe: z.string().optional(),
    fitting: FittingOptionsSchema.partial().optional(),
    name: z.string().optional(),
  }),
  z.object({
    kind: z.literal("sketch"),
    imageBase64: z.string(),
    prompt: z.string().optional(),
    pipe: z.string().optional(),
  }),
]);
export type PlanRequest = z.infer<typeof PlanRequestSchema>;

export interface Planner {
  readonly name: string;
  plan(req: PlanRequest): Promise<Assembly>;
}

/** 找节点上朝向 target 的端口下标 */
export function portTowards(node: Assembly["nodes"][number], target: Vec3): number {
  const dirs = worldPorts(node);
  let best = -1, bestAng = Infinity;
  dirs.forEach((d, i) => {
    const a = angleBetween(d, target);
    if (a < bestAng) { bestAng = a; best = i; }
  });
  if (bestAng > 1e-3) throw new Error(`节点 ${node.id} 没有朝向 [${target}] 的端口`);
  return best;
}

/** 给定世界坐标下想要的端口方向集合，选一种接头 + 旋转 */
export function pickFitting(desired: Vec3[], candidates: FittingTypeId[] = Object.keys(FITTING_TYPES) as FittingTypeId[]): { fitting: FittingTypeId; rotation: Vec3 } {
  for (const f of candidates) {
    const local = FITTING_TYPES[f].ports;
    if (local.length !== desired.length) continue;
    const rot = findCubeRotation(local, desired);
    if (rot) return { fitting: f, rotation: rot };
  }
  throw new Error(`没有接头能提供端口方向 ${JSON.stringify(desired)}`);
}

/** 立方框架：8 个三向角 + 12 根管 */
export function planBoxFrame(params: z.infer<typeof BoxFrameParamsSchema>, pipe = DEFAULT_PIPE_ID, fitting: AssemblyInput["fitting"] = {}, name = "box-frame"): Assembly {
  const { width: W, depth: D, height: H } = BoxFrameParamsSchema.parse(params);
  const nodes: AssemblyInput["nodes"] = [];
  const segments: AssemblyInput["segments"] = [];
  const cornerId = (x: number, y: number, z: number) => `c${x}${y}${z}`;
  for (const x of [0, 1]) for (const y of [0, 1]) for (const z of [0, 1]) {
    const desired: Vec3[] = [
      [x === 0 ? 1 : -1, 0, 0],
      [0, y === 0 ? 1 : -1, 0],
      [0, 0, z === 0 ? 1 : -1],
    ];
    const { fitting: f, rotation } = pickFitting(desired, ["corner3"]);
    nodes.push({ id: cornerId(x, y, z), fitting: f, position: [x * W, y * D, z * H], rotation });
  }
  const asmNodes = nodes.map((n) => ({ ...n, rotation: n.rotation ?? ([0, 0, 0] as Vec3) }));
  const byId = new Map(asmNodes.map((n) => [n.id, n]));
  const link = (a: string, b: string, dir: Vec3, tag: string) => {
    const na = byId.get(a)!, nb = byId.get(b)!;
    segments.push({
      id: tag,
      from: { node: a, port: portTowards(na, dir) },
      to: { node: b, port: portTowards(nb, [-dir[0], -dir[1], -dir[2]]) },
    });
  };
  for (const y of [0, 1]) for (const z of [0, 1]) link(cornerId(0, y, z), cornerId(1, y, z), [1, 0, 0], `x-y${y}z${z}`);
  for (const x of [0, 1]) for (const z of [0, 1]) link(cornerId(x, 0, z), cornerId(x, 1, z), [0, 1, 0], `y-x${x}z${z}`);
  for (const x of [0, 1]) for (const y of [0, 1]) link(cornerId(x, y, 0), cornerId(x, y, 1), [0, 0, 1], `z-x${x}y${y}`);
  return AssemblySchema.parse({
    version: 1,
    name,
    pipe,
    fitting,
    nodes,
    segments,
    notes: [`立方框架，轴线尺寸 ${W}×${D}×${H} mm（X×Y×Z）`],
  });
}

/** 规则规划器：只会模板；自然语言/草图留给 LLM 规划器 */
export class RulePlanner implements Planner {
  readonly name = "rule";
  async plan(req: PlanRequest): Promise<Assembly> {
    if (req.kind === "structure" && req.template === "box-frame") {
      return planBoxFrame(req.params, req.pipe ?? DEFAULT_PIPE_ID, req.fitting ?? {}, req.name);
    }
    throw new Error(`RulePlanner 不支持该请求：${req.kind}（自然语言/草图需要 LLM 规划器，M4 实现）`);
  }
}
