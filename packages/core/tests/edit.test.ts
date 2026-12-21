import { describe, expect, it } from "vitest";
import { PipeLibrary } from "../src/core/pipes.js";
import { resolveAssembly } from "../src/core/assembly.js";
import { buildBom } from "../src/core/bom.js";
import { moveNode, moveFreeEnd, setSegmentCenterDistance, setNodeFitting, realignNode } from "../src/core/edit.js";
import { planBoxFrame } from "../src/ai/planner.js";
import { parseAssembly } from "../src/core/assembly.js";

const pipes = new PipeLibrary();
const pos = (a: ReturnType<typeof planBoxFrame>, id: string) => a.nodes.find((n) => n.id === id)!.position;

describe("约束编辑：轴向传播", () => {
  it("抬高框架一个顶角 100：整个顶面抬起，四条腿变长，其余不变", () => {
    const a = planBoxFrame({ width: 600, depth: 400, height: 800 });
    const b = moveNode(a, "c111", [600, 400, 900]);
    for (const x of [0, 1]) for (const y of [0, 1]) {
      expect(pos(b, `c${x}${y}1`)[2]).toBe(900);
      expect(pos(b, `c${x}${y}0`)[2]).toBe(0);
    }
    expect(pos(b, "c000")).toEqual([0, 0, 0]);
    const r = resolveAssembly(b, pipes);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    const cuts = buildBom(r, pipes).cuts.map((c) => [c.length, c.qty]);
    expect(cuts[0]).toEqual([867, 4]); // 腿 900 - 2*16.43
  });
  it("把一个角沿 X 推 200：x=600 的整面跟着走，X 向管变长", () => {
    const a = planBoxFrame({ width: 600, depth: 400, height: 800 });
    const b = moveNode(a, "c100", [800, 0, 0]);
    for (const y of [0, 1]) for (const z of [0, 1]) expect(pos(b, `c1${y}${z}`)[0]).toBe(800);
    for (const y of [0, 1]) for (const z of [0, 1]) expect(pos(b, `c0${y}${z}`)[0]).toBe(0);
    expect(resolveAssembly(b, pipes).warnings).toEqual([]);
  });
  it("改管的中心距：from 不动，to 侧结构跟着走", () => {
    const a = planBoxFrame({ width: 600, depth: 400, height: 800 });
    const b = setSegmentCenterDistance(a, "z-x0y0", 1000);
    expect(pos(b, "c000")[2]).toBe(0);
    for (const x of [0, 1]) for (const y of [0, 1]) expect(pos(b, `c${x}${y}1`)[2]).toBe(1000);
  });
  it("自由端：沿管方向改坐标只改长度；垂直方向改坐标会带着接头一起走", () => {
    const a = parseAssembly({
      version: 1, pipe: pipes.defaultId,
      nodes: [{ id: "e1", fitting: "elbow90", position: [0, 0, 0] }],
      segments: [
        { id: "p1", from: { node: "e1", port: 0 }, to: { free: [300, 0, 0] } },
        { id: "p2", from: { node: "e1", port: 1 }, to: { free: [0, 200, 0] } },
      ],
    });
    const b = moveFreeEnd(a, "p1", "to", [500, 0, 0]);
    expect(pos(b, "e1")).toEqual([0, 0, 0]);
    const c = moveFreeEnd(a, "p1", "to", [300, 0, 150]);
    expect(pos(c, "e1")).toEqual([0, 0, 150]);
    const p2 = c.segments.find((s) => s.id === "p2")!.to;
    expect("free" in p2 && p2.free).toEqual([0, 200, 150]);
    expect(resolveAssembly(c, pipes).warnings).toEqual([]);
  });
});

describe("约束编辑：接头类型与朝向", () => {
  it("把框架一个角从三向角改成四向角：自动选朝向，端口重编号，无告警", () => {
    const a = planBoxFrame({ width: 600, depth: 400, height: 800 });
    const r = setNodeFitting(a, "c000", "corner4");
    expect(r.error).toBeUndefined();
    const res = resolveAssembly(r.assembly, pipes);
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
  });
  it("改成满足不了连接的类型会报错（弯头接三根管）", () => {
    const a = planBoxFrame({ width: 600, depth: 400, height: 800 });
    expect(setNodeFitting(a, "c000", "elbow90").error).toBeTruthy();
  });
  it("朝向被改坏后 realignNode 能修回来", () => {
    const a = planBoxFrame({ width: 600, depth: 400, height: 800 });
    const broken = { ...a, nodes: a.nodes.map((n) => (n.id === "c000" ? { ...n, rotation: [0, 0, 90] as [number, number, number] } : n)) };
    expect(resolveAssembly(broken, pipes).warnings.length).toBeGreaterThan(0);
    const fixed = realignNode(broken, "c000");
    expect(fixed.error).toBeUndefined();
    expect(resolveAssembly(fixed.assembly, pipes).warnings).toEqual([]);
  });
});
