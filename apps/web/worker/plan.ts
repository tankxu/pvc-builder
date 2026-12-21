/**
 * AI 自动搭：自然语言 → 节点/连线图（Claude 结构化输出）→ graphToAssembly 自动选接头 → resolveAssembly 校验。
 * 校验不过就把错误回灌给 Claude 修一轮。
 */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { FITTING_TYPES, PipeLibrary, buildBom, resolveAssembly, type Assembly } from "@pvc/core";
import { graphToAssembly } from "@pvc/core/ai";
import type { Env } from "./env.js";
import { HttpError } from "./util.js";

const PointSchema = z.object({ x: z.number(), y: z.number(), z: z.number() });
const LlmGraphSchema = z.object({
  name: z.string().describe("方案名，中文，10 字以内"),
  reasoning: z.string().describe("一两句话说明布局思路和主要尺寸"),
  nodes: z
    .array(
      z.object({
        id: z.string().describe("短 id，如 c000、t1"),
        position: PointSchema.describe("节点中心坐标，mm。Z 向上，地面 z=0"),
      }),
    )
    .describe("每个接头一个节点"),
  segments: z
    .array(
      z.object({
        from: z.string().describe("起点节点 id"),
        to: z.string().describe("终点节点 id"),
      }),
    )
    .describe("每根管一条，连接两个节点。管必须与 X、Y 或 Z 轴平行"),
  notes: z.array(z.string()).describe("给用户的提示：假设、可调参数、装配建议，中文"),
});
type LlmGraph = z.infer<typeof LlmGraphSchema>;

const pipes = new PipeLibrary();

function systemPrompt(pipeId: string): string {
  const p = pipes.get(pipeId);
  const fittings = Object.entries(FITTING_TYPES)
    .map(([id, f]) => `${id}（${f.label}，${f.ports.length} 口）`)
    .join("、");
  return `你是 PVC 管结构设计助手。用户用标准 PVC 管和 3D 打印接头搭结构（支架、桌子、框架、吸水台等）。
你输出的是「节点 + 连线」图：节点是接头中心点，连线是管。程序会根据每个节点的连线方向自动选择接头（${fittings}）并计算管的切割长度。

硬性规则：
1. 坐标单位 mm，Z 轴向上，地面 z=0。所有管必须平行于 X、Y 或 Z 轴（接头只有 90° 口），所以相连的两个节点必须有两个坐标相同。
2. 一个节点最多 5 根管，方向互相垂直或对穿；不能有两根管从同一节点朝同一方向。
3. 结构要能站稳：落地的腿底部用一个节点收口（会自动成为堵头/脚），桌面或台面要有四周框架，高度超过 600 mm 要加横撑。
4. 相连节点间距至少 ${Math.round(p.od * 4)} mm，否则管太短插不进两个承口。
5. 用户没说的尺寸自己定合理值并写进 notes。多个零件（比如桌面 + 下层置物架）都要连成一体。

当前管材：${p.label}，外径 ${p.od} mm。`;
}

export interface PlanResult {
  assembly: Assembly;
  problems: string[];
  reasoning: string;
  usage: { input: number; output: number };
  rounds: number;
}

export async function planWithClaude(env: Env, prompt: string, pipeId: string, style: string): Promise<PlanResult> {
  if (!env.ANTHROPIC_API_KEY) throw new HttpError(503, "AI 规划未启用：管理员还没有配置 ANTHROPIC_API_KEY");
  if (!pipes.has(pipeId)) throw new HttpError(400, `未知管材 ${pipeId}`);
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: prompt }];
  const usage = { input: 0, output: 0 };
  let last: { assembly: Assembly; problems: string[]; reasoning: string } | null = null;

  for (let round = 1; round <= 3; round++) {
    const res = await client.messages.parse({
      model: env.CLAUDE_MODEL || "claude-opus-5-5",
      max_tokens: 16000,
      system: systemPrompt(pipeId),
      messages,
      output_config: { format: zodOutputFormat(LlmGraphSchema), effort: "medium" },
    });
    usage.input += res.usage.input_tokens;
    usage.output += res.usage.output_tokens;
    if (res.stop_reason === "refusal") throw new HttpError(422, "模型拒绝了这个请求");
    const g = res.parsed_output as LlmGraph | null;
    if (!g) throw new HttpError(502, "模型没有返回可解析的方案");

    const { assembly, problems } = graphToAssembly({
      name: g.name,
      pipe: pipeId,
      fitting: { style: style as "round" | "angular" | "ribbed" },
      nodes: g.nodes.map((n) => ({ id: n.id, position: [n.position.x, n.position.y, n.position.z] })),
      segments: g.segments.map((s) => ({ from: s.from, to: s.to })),
      notes: [g.reasoning, ...g.notes],
    });
    const resolved = resolveAssembly(assembly, pipes);
    const issues = [...problems, ...resolved.errors, ...resolved.warnings];
    last = { assembly, problems: issues, reasoning: g.reasoning };
    if (issues.length === 0 || assembly.nodes.length === 0 && round === 3) {
      return { ...last, usage, rounds: round };
    }
    if (round === 3) break;
    messages.push({ role: "assistant", content: JSON.stringify(g) });
    messages.push({
      role: "user",
      content: `程序校验发现以下问题，请修正后重新输出完整方案（保持其它部分不变）：\n- ${issues.join("\n- ")}`,
    });
  }
  if (!last) throw new HttpError(502, "规划失败");
  return { ...last, usage, rounds: 3 };
}

export function summarize(assembly: Assembly) {
  const r = resolveAssembly(assembly, pipes);
  const bom = buildBom(r, pipes);
  return { nodes: assembly.nodes.length, segments: assembly.segments.length, totalCutLength: bom.totalCutLength, sticks: bom.sticks.count, warnings: r.warnings, errors: r.errors };
}
