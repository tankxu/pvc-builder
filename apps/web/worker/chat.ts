/**
 * 会话式 AI 搭建：多轮对话 + 图片/PDF 附件 + propose_plan 工具。
 * Claude 可以聊（澄清需求、解释），也可以调用 propose_plan 给出「节点 + 连线」图；
 * 程序自动选接头、校验，把问题作为 tool_result 回给 Claude 修正；通过则应用到画布。
 */
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { FITTING_TYPES, MIN_PORT_ANGLE_DEG, PartSchema, PipeLibrary, buildBom, parseAssembly, resolveAssembly, validatePartStatic, type Assembly, type Part } from "@pvc/core";
import { graphToAssembly } from "@pvc/core/ai";
import type { Env } from "./env.js";
import { HttpError } from "./util.js";

const pipes = new PipeLibrary();

/* ---------- 客户端消息格式 ---------- */
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export const ChatContentSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string().max(20000) }),
  z.object({ type: z.literal("image"), mediaType: z.enum(IMAGE_TYPES), data: z.string().max(7_000_000), name: z.string().optional() }),
  z.object({ type: z.literal("document"), mediaType: z.literal("application/pdf"), data: z.string().max(12_000_000), name: z.string().optional() }),
]);
export const ChatMessageSchema = z.object({ role: z.enum(["user", "assistant"]), content: z.array(ChatContentSchema).min(1).max(12) });
export const ChatRequestSchema = z.object({
  messages: z.array(ChatMessageSchema).min(1).max(40),
  pipe: z.string().default(pipes.defaultId),
  style: z.enum(["round", "angular", "ribbed"]).default("round"),
  /** 画布上的当前方案（可能是用户手动摆的），让 Claude 在此基础上改 */
  assembly: z.unknown().optional(),
});
export type ChatRequest = z.infer<typeof ChatRequestSchema>;

/* ---------- propose_plan 工具 ---------- */
const PointSchema = z.object({ x: z.number(), y: z.number(), z: z.number() });
const PlanInputSchema = z.object({
  name: z.string(),
  reasoning: z.string(),
  nodes: z.array(z.object({ id: z.string(), position: PointSchema })),
  segments: z.array(z.object({ from: z.string(), to: z.string() })),
  notes: z.array(z.string()),
});
type PlanInput = z.infer<typeof PlanInputSchema>;

const PLAN_TOOL: Anthropic.Tool = {
  name: "propose_plan",
  description:
    "提交或更新 PVC 管结构方案。给出节点（接头中心点）和连线（管）。程序会自动为每个节点选接头类型和旋转、计算切割长度并校验；若校验失败会把问题返回给你修正。要改现有方案时，提交完整的新方案（不是增量）。",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      name: { type: "string", description: "方案名，中文，10 字以内" },
      reasoning: { type: "string", description: "一两句话说明布局思路和主要尺寸" },
      nodes: {
        type: "array",
        description: "每个接头一个节点",
        items: {
          type: "object",
          properties: {
            id: { type: "string", description: "短 id，如 c000、t1" },
            position: {
              type: "object",
              description: "节点中心坐标 mm，Z 向上，地面 z=0",
              properties: { x: { type: "number" }, y: { type: "number" }, z: { type: "number" } },
              required: ["x", "y", "z"],
              additionalProperties: false,
            },
          },
          required: ["id", "position"],
          additionalProperties: false,
        },
      },
      segments: {
        type: "array",
        description: "每根管一条，连接两个节点；方向任意（斜管也可以）",
        items: {
          type: "object",
          properties: { from: { type: "string" }, to: { type: "string" } },
          required: ["from", "to"],
          additionalProperties: false,
        },
      },
      notes: { type: "array", items: { type: "string" }, description: "给用户的提示：假设、可调参数、装配建议，中文" },
    },
    required: ["name", "reasoning", "nodes", "segments", "notes"],
    additionalProperties: false,
  },
};

// 严格模式不支持 minItems/maxItems（只能 0 或 1），长度由服务端 zod 校验
const VEC3 = { type: "array", items: { type: "number" }, description: "三个数 [x, y, z]" } as const;
const PARTS_TOOL: Anthropic.Tool = {
  name: "propose_parts",
  description:
    "添加或替换自定义 3D 打印零件（铰链、门闩、卡扣、脚垫、挂钩、板材固定夹等任何接头以外的东西）。每个零件用命名基本体 + 布尔运算描述，程序渲染成 STL。坐标 mm、零件本地坐标、Z 向上、基本体默认以原点为中心；pipeClamp/socket 的内径会自动等于当前管材外径 + 间隙。",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      mode: { type: "string", enum: ["add", "replace"], description: "add 追加（同 id 覆盖），replace 用这批零件替换全部现有零件" },
      parts: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string", description: "短 id，如 hinge、latch" },
            name: { type: "string", description: "中文名" },
            description: { type: "string", description: "用途、装在哪根管/哪个接头上、怎么固定" },
            qty: { type: "integer", description: "数量" },
            printNotes: { type: "string", description: "材料、打印朝向、是否要支撑" },
            shapes: {
              type: "array",
              description: "基本体列表",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  kind: { type: "string", enum: ["box", "cylinder", "sphere", "tube", "pipeClamp", "socket", "wedge"] },
                  size: { ...VEC3, description: "box/wedge 的 [x,y,z]；其它 kind 填 [0,0,0]" },
                  params: {
                    type: "object",
                    description: "cylinder: d,h(,d2)；sphere: d；tube: od,id,h；pipeClamp: width,wall(,gap)；socket: depth,wall(,floor)；box/wedge 不用（填 {}）。用不到的键填 0",
                    properties: { d: { type: "number" }, d2: { type: "number" }, h: { type: "number" }, od: { type: "number" }, id: { type: "number" }, width: { type: "number" }, wall: { type: "number" }, gap: { type: "number" }, depth: { type: "number" }, floor: { type: "number" } },
                    required: ["d", "d2", "h", "od", "id", "width", "wall", "gap", "depth", "floor"],
                    additionalProperties: false,
                  },
                  rotate: { ...VEC3, description: "绕 X、Y、Z 的旋转（度），先旋转后平移" },
                  translate: VEC3,
                },
                required: ["name", "kind", "size", "params", "rotate", "translate"],
                additionalProperties: false,
              },
            },
            ops: {
              type: "array",
              description: "布尔运算列表，按顺序执行；difference = 第一个输入减去其余",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  op: { type: "string", enum: ["union", "difference", "intersection", "hull"] },
                  inputs: { type: "array", items: { type: "string" } },
                  rotate: VEC3,
                  translate: VEC3,
                },
                required: ["name", "op", "inputs", "rotate", "translate"],
                additionalProperties: false,
              },
            },
            result: { type: "string", description: "最终实体的名字" },
            placement: {
              type: "object",
              description: "在装配坐标里的位置与旋转；不摆放时 position 填 [0,0,-1]（程序视为未摆放）",
              properties: { position: VEC3, rotation: VEC3 },
              required: ["position", "rotation"],
              additionalProperties: false,
            },
          },
          required: ["id", "name", "description", "qty", "printNotes", "shapes", "ops", "result", "placement"],
          additionalProperties: false,
        },
      },
    },
    required: ["mode", "parts"],
    additionalProperties: false,
  },
};

const PARTS_GUIDE = `
零件设计（propose_parts）要点：
- 基本体默认中心在原点：box(size)、cylinder(d,h 沿 Z)、sphere(d)、tube(od,id,h)、wedge(size，直角三棱柱)。
- pipeClamp(width,wall,gap)：抱在当前管上的箍，内径自动 = 管外径 + 间隙，轴向 Z；gap>0 在 +X 侧开口，可配螺丝夹紧或做卡扣。
- socket(depth,wall,floor)：套在管端的承口杯，口朝 +Z。
- 螺丝孔就用 cylinder 做 difference：M3 自攻孔 d=2.6，M4 过孔 d=4.4，M5 过孔 d=5.4。
- 壁厚 ≥ 3 mm，活动配合留 0.3–0.5 mm 间隙，零件最大 256 mm。
- 典型做法：铰链 = pipeClamp(门框管) + 耳片 box + 销孔，另一半 pipeClamp(门扇管) + 耳片；门闩 = 滑块 + 导轨箍；脚垫 = socket + 加宽底盘；板材夹 = pipeClamp + 带螺丝孔的平台。
- 给每个零件写清楚装在哪根管的哪个高度（placement 用装配坐标），数量算对（一扇门通常 2 个铰链 + 1 个门闩）。
`;

function stableSystem(pipeId: string): string {
  const p = pipes.get(pipeId);
  const fittings = Object.entries(FITTING_TYPES).map(([id, f]) => `${id}（${f.label}，${f.ports.length} 口）`).join("、");
  return `你是 PVC Builder 里的结构设计助手。用户用标准 PVC 管和 3D 打印接头搭结构（支架、桌子、框架、吸水台等）。你和用户多轮对话：需求不清就先问一两个关键问题；需求清楚就直接调用 propose_plan 给出方案；用户要改尺寸、加层、加撑时，基于「当前方案」提交完整的新方案。用户可能上传草图、照片或 PDF，请从中读取尺寸、形状和连接关系，看不清的地方明确说出你的假设。

方案是「节点 + 连线」图：节点是接头中心点，连线是管。程序会根据每个节点上各根管的方向自动生成接头：方向正好是 90° 组合时用标准件（${fittings}），否则按实际角度生成一个自定义接头——用户有 3D 打印机，任何角度、任何口数（≤8）的接头都能打印。所以管可以朝任意方向走：斜撑、人字屋顶、三角桁架、放射状支架都可以直接做，不必迁就直角。

规则：
1. 坐标单位 mm，Z 轴向上，地面 z=0。
2. 同一节点上两根管的夹角至少 ${MIN_PORT_ANGLE_DEG}°，否则承口会挤在一起；一个节点最多 8 根管。
3. 结构要能站稳、够刚：落地的腿底部用一个节点收口（自动成为堵头/脚），大跨度加横撑或斜撑（三角形比矩形稳），台面要有四周框架。
4. 相连节点间距至少 ${Math.round(p.od * 4)} mm，否则管太短插不进两个承口。
5. 用户没说的尺寸自己定合理值并写进 notes。多个零件都要连成一体。
6. 简单优先：能用直角解决的地方用直角（标准件更省打印时间），确实需要斜向时大胆用斜管。

除了管和接头，用户常常还需要活动件和附件（门的铰链和门闩、固定板材的夹子、脚垫、挂钩、滑轨……）。这些用 propose_parts 设计成可打印零件，别只在文字里说"需要一个铰链"。
${PARTS_GUIDE}
回复用中文，简洁。调用工具前后不必复述整个方案，说清改了什么、关键尺寸和注意事项即可。

当前管材：${p.label}，外径 ${p.od} mm。`;
}

function assemblyContext(asm: Assembly | null): string {
  if (!asm || asm.nodes.length === 0) return "当前画布是空的。";
  const nodes = asm.nodes.map((n) => `${n.id}(${n.position.map((v) => Math.round(v)).join(",")}) ${n.fitting === "custom" ? `custom${n.ports?.length ?? 0}` : n.fitting}`).join("; ");
  const segs = asm.segments
    .map((s) => `${"node" in s.from ? s.from.node : `free(${s.from.free.map(Math.round)})`}→${"node" in s.to ? s.to.node : `free(${s.to.free.map(Math.round)})`}`)
    .join("; ");
  const parts = (asm.parts ?? []).length ? `\n零件：${asm.parts.map((p) => `${p.id}「${p.name}」×${p.qty}${p.placement ? `@(${p.placement.position.map(Math.round)})` : ""}`).join("; ")}` : "";
  return `当前画布上的方案「${asm.name}」：\n节点：${nodes}\n连线：${segs}${parts}\n如需修改结构，请提交完整的新方案（propose_plan）；零件用 propose_parts 增改。`;
}

function toAnthropicContent(c: z.infer<typeof ChatContentSchema>): Anthropic.ContentBlockParam {
  if (c.type === "text") return { type: "text", text: c.text };
  if (c.type === "image") return { type: "image", source: { type: "base64", media_type: c.mediaType, data: c.data } };
  return { type: "document", source: { type: "base64", media_type: "application/pdf", data: c.data }, title: c.name ?? "attachment.pdf" };
}

export type ChatEvent =
  | { type: "status"; message: string }
  | { type: "thinking"; delta: string }
  | { type: "text"; delta: string }
  | { type: "progress"; nodes: number; segments: number }
  | { type: "issues"; issues: string[] }
  | { type: "plan"; assembly: Assembly; summary: { nodes: number; segments: number; totalCutLength: number; sticks: number }; problems: string[] }
  | { type: "done"; text: string; usage: { input: number; output: number }; toolRounds: number }
  | { type: "error"; message: string };

type PartsResult = { ok: true; assembly: Assembly; added: Part[] } | { ok: false; error: string };
function handleParts(input: unknown, current: Assembly | null): PartsResult {
  const req = z.object({ mode: z.enum(["add", "replace"]), parts: z.array(z.unknown()).min(1).max(20) }).safeParse(input);
  if (!req.success) return { ok: false, error: `参数不合法：${req.error.message.slice(0, 300)}` };
  const added: Part[] = [];
  const errors: string[] = [];
  for (const raw of req.data.parts) {
    // 未摆放约定：position [0,0,-1]
    const r = PartSchema.safeParse(raw);
    if (!r.success) { errors.push(r.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("；")); continue; }
    const part = r.data;
    if (part.placement && part.placement.position[2] < 0 && part.placement.position[0] === 0 && part.placement.position[1] === 0) part.placement = undefined;
    const problems = validatePartStatic(part);
    if (problems.length) { errors.push(problems.join("；")); continue; }
    added.push(part);
  }
  if (errors.length) return { ok: false, error: `零件校验失败，请修正后重新提交：\n- ${errors.join("\n- ")}` };
  const base = current ?? parseAssembly({ version: 1, name: "零件", pipe: pipes.defaultId, nodes: [], segments: [] });
  const existing = req.data.mode === "replace" ? [] : (base.parts ?? []).filter((p) => !added.some((a) => a.id === p.id));
  return { ok: true, assembly: { ...base, parts: [...existing, ...added] } as Assembly, added };
}

export async function chatStream(env: Env, req: ChatRequest, emit: (e: ChatEvent) => Promise<void> | void): Promise<{ text: string; usage: { input: number; output: number }; plans: number }> {
  if (!env.ANTHROPIC_API_KEY) throw new HttpError(503, "AI 未启用：管理员还没有配置 ANTHROPIC_API_KEY");
  if (!pipes.has(req.pipe)) throw new HttpError(400, `未知管材 ${req.pipe}`);
  if (req.messages[req.messages.length - 1].role !== "user") throw new HttpError(400, "最后一条必须是用户消息");
  let current: Assembly | null = null;
  if (req.assembly) {
    try { current = parseAssembly(req.assembly); } catch { current = null; }
  }
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const convo: Anthropic.MessageParam[] = req.messages.map((m) => ({ role: m.role, content: m.content.map(toAnthropicContent) }));
  const usage = { input: 0, output: 0 };
  let fullText = "";
  let plans = 0;

  for (let round = 0; round <= 4; round++) {
    const stream = client.messages.stream({
      model: env.CLAUDE_MODEL || "claude-opus-5-5",
      max_tokens: 16000,
      system: [
        { type: "text", text: stableSystem(req.pipe), cache_control: { type: "ephemeral" } },
        { type: "text", text: assemblyContext(current) },
      ],
      messages: convo,
      tools: [PLAN_TOOL, PARTS_TOOL],
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: "medium" },
    });
    let lastProgress = 0;
    stream.on("thinking", (delta) => { void emit({ type: "thinking", delta }); });
    stream.on("text", (delta) => { fullText += delta; void emit({ type: "text", delta }); });
    stream.on("inputJson", (partial) => {
      const now = Date.now();
      if (now - lastProgress < 150) return;
      lastProgress = now;
      void emit({ type: "progress", nodes: (partial.match(/"position"/g) ?? []).length, segments: (partial.match(/"from"/g) ?? []).length });
    });
    stream.on("contentBlock", (block) => { if (block.type === "tool_use") void emit({ type: "status", message: block.name === "propose_parts" ? "收到零件设计，正在校验…" : "收到方案，正在选接头并校验…" }); });
    const final = await stream.finalMessage();
    usage.input += final.usage.input_tokens;
    usage.output += final.usage.output_tokens;
    if (final.stop_reason === "refusal") throw new HttpError(422, "模型拒绝了这个请求");
    if (final.stop_reason === "max_tokens") throw new HttpError(502, "回复超出长度上限，请把需求拆小一点");
    convo.push({ role: "assistant", content: final.content });

    const toolUses = final.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    if (toolUses.length === 0) break;
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const tu of toolUses) {
      if (tu.name === "propose_parts") {
        const r = handleParts(tu.input, current);
        if (!r.ok) { results.push({ type: "tool_result", tool_use_id: tu.id, content: r.error }); continue; }
        const cur = r.assembly;
        current = cur;
        plans++;
        const bom = buildBom(resolveAssembly(cur, pipes), pipes);
        await emit({ type: "plan", assembly: cur, summary: { nodes: cur.nodes.length, segments: cur.segments.length, totalCutLength: bom.totalCutLength, sticks: bom.sticks.count }, problems: [] });
        results.push({ type: "tool_result", tool_use_id: tu.id, content: `零件已加入方案：${r.added.map((p) => `${p.name}×${p.qty}`).join("、")}。现在共 ${cur.parts.length} 种零件。请用一两句话告诉用户零件怎么装。` });
        continue;
      }
      const parsed = PlanInputSchema.safeParse(tu.input);
      if (!parsed.success) {
        results.push({ type: "tool_result", tool_use_id: tu.id, is_error: true, content: `参数不合法：${parsed.error.message.slice(0, 500)}` });
        continue;
      }
      const g: PlanInput = parsed.data;
      const { assembly, problems } = graphToAssembly({
        name: g.name,
        pipe: req.pipe,
        fitting: { style: req.style },
        nodes: g.nodes.map((n) => ({ id: n.id, position: [n.position.x, n.position.y, n.position.z] })),
        segments: g.segments.map((s) => ({ from: s.from, to: s.to })),
        notes: [g.reasoning, ...g.notes],
      });
      const resolved = resolveAssembly(assembly, pipes);
      const issues = [...problems, ...resolved.errors, ...resolved.warnings];
      if (issues.length > 0 && round < 4) {
        await emit({ type: "issues", issues });
        results.push({ type: "tool_result", tool_use_id: tu.id, content: `程序校验发现以下问题，请修正后重新提交完整方案：\n- ${issues.join("\n- ")}` });
        continue;
      }
      const bom = buildBom(resolved, pipes);
      const summary = { nodes: assembly.nodes.length, segments: assembly.segments.length, totalCutLength: bom.totalCutLength, sticks: bom.sticks.count };
      plans++;
      current = assembly;
      await emit({ type: "plan", assembly, summary, problems: issues });
      const fittingSummary = bom.fittings.map((f) => `${f.label}×${f.qty}`).join("、");
      results.push({
        type: "tool_result",
        tool_use_id: tu.id,
        content: `方案已应用到画布：${summary.nodes} 个接头（${fittingSummary}）、${summary.segments} 根管，切割总长 ${summary.totalCutLength} mm，需 ${summary.sticks} 根 4 m 管。${issues.length ? `仍有提醒：${issues.join("；")}` : "校验通过。"} 请用一两句话告诉用户你做了什么和注意事项。`,
      });
    }
    convo.push({ role: "user", content: results });
    await emit({ type: "status", message: "Claude 正在确认…" });
  }
  return { text: fullText, usage, plans };
}
