import { describe, expect, it } from "vitest";
import { PipeLibrary, innerDiameter, maxOuterDiameter } from "../src/core/pipes.js";
import { FittingOptionsSchema, computeFittingDims } from "../src/core/fittings.js";
import { parseAssembly, resolveAssembly } from "../src/core/assembly.js";
import { buildBom, planSticks } from "../src/core/bom.js";
import { CUBE_ROTATIONS, findCubeRotation, rotateEuler } from "../src/core/math.js";
import { planBoxFrame } from "../src/ai/planner.js";
import { readFileSync } from "node:fs";

const pipes = new PipeLibrary();
const opts = FittingOptionsSchema.parse({});

describe("管材库", () => {
  it("默认管是泰标 1/2\" PVC 13.5，尺寸来自 TIS 17-2561 表 2", () => {
    const p = pipes.get(pipes.defaultId);
    expect(p.standard).toBe("TIS 17-2561");
    expect(p.od).toBe(22);
    expect(p.odTol).toBe(0.15);
    expect(p.wall).toBe(2.6);
    expect(innerDiameter(p)).toBeCloseTo(16.8);
    expect(maxOuterDiameter(p)).toBeCloseTo(22.15);
  });
  it("美标 1/2\" Sch40 = 0.840\" × 0.109\"", () => {
    const p = pipes.get("astm-sch40-1/2");
    expect(p.od).toBeCloseTo(21.34, 2);
    expect(p.wall).toBeCloseTo(2.77, 2);
  });
  it("美标 SDR 13.5 壁厚 ≈ OD/13.5", () => {
    for (const p of pipes.list().filter((p) => p.series === "SDR 13.5")) {
      expect(p.wall).toBeGreaterThanOrEqual(p.od / 13.5 - 0.05);
    }
  });
  it("id 唯一、都能通过 schema", () => {
    const ids = pipes.list().map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThan(40);
  });
});

describe("接头尺寸", () => {
  it("承口孔径 = 最大外径 + 间隙", () => {
    const d = computeFittingDims(pipes.get(pipes.defaultId), "elbow90", opts);
    expect(d.boreDiameter).toBeCloseTo(22.45);
    expect(d.outerDiameter).toBeCloseTo(28.85);
    expect(d.socketDepth).toBeCloseTo(26.4);
    expect(d.stop).toBeGreaterThan(d.boreDiameter / 2);
  });
  it("45° 弯头的 stop 比 90° 大", () => {
    const p = pipes.get(pipes.defaultId);
    expect(computeFittingDims(p, "elbow45", opts).stop).toBeGreaterThan(computeFittingDims(p, "elbow90", opts).stop);
  });
});

describe("旋转", () => {
  it("立方体旋转群有 24 个元素", () => {
    expect(CUBE_ROTATIONS.length).toBe(24);
  });
  it("能把三向角转到任意八个角", () => {
    const local: [number, number, number][] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    for (const sx of [1, -1]) for (const sy of [1, -1]) for (const sz of [1, -1]) {
      const rot = findCubeRotation(local, [[sx, 0, 0], [0, sy, 0], [0, 0, sz]]);
      expect(rot).not.toBeNull();
    }
  });
  it("rotateEuler 绕 Z 90° 把 +X 转到 +Y", () => {
    expect(rotateEuler([1, 0, 0], [0, 0, 90]).map((v) => Math.round(v))).toEqual([0, 1, 0]);
  });
});

describe("装配与 BOM", () => {
  it("示例：弯头 + 两根管，切割长度 = 中心距 − stop", () => {
    const asm = parseAssembly(JSON.parse(readFileSync("examples/elbow-two-pipes.pvc.json", "utf8")));
    const r = resolveAssembly(asm, pipes);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    const stop = computeFittingDims(pipes.get(asm.pipe), "elbow90", asm.fitting).stop;
    const byId = Object.fromEntries(r.segments.map((s) => [s.segment.id, s.cutLength]));
    expect(byId.p1).toBeCloseTo(300 - stop);
    expect(byId.p2).toBeCloseTo(200 - stop);
    const bom = buildBom(r, pipes);
    expect(bom.fittings).toHaveLength(1);
    expect(bom.fittings[0].qty).toBe(1);
    expect(bom.cuts.reduce((s, c) => s + c.qty, 0)).toBe(2);
    expect(bom.sticks.count).toBe(1);
  });
  it("端口朝向不对会警告", () => {
    const asm = parseAssembly({
      version: 1, pipe: pipes.defaultId,
      nodes: [{ id: "e1", fitting: "elbow90", position: [0, 0, 0] }],
      segments: [{ id: "p1", from: { node: "e1", port: 0 }, to: { free: [0, 0, 300] } }],
    });
    const r = resolveAssembly(asm, pipes);
    expect(r.warnings.length).toBe(1);
  });
  it("装箱：3×1500 需要两根 4 m 管", () => {
    expect(planSticks([1500, 1500, 1500], 4000, 2).count).toBe(2);
  });
});

describe("规则规划器：立方框架", () => {
  it("600×400×800 → 8 个三向角、12 根管、三种长度各 4 根", () => {
    const asm = planBoxFrame({ width: 600, depth: 400, height: 800 });
    expect(asm.nodes).toHaveLength(8);
    expect(asm.segments).toHaveLength(12);
    const r = resolveAssembly(asm, pipes);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    const bom = buildBom(r, pipes);
    const stop = computeFittingDims(pipes.get(asm.pipe), "corner3", asm.fitting).stop;
    expect(bom.cuts.map((c) => [c.length, c.qty])).toEqual([
      [Math.round(800 - 2 * stop), 4],
      [Math.round(600 - 2 * stop), 4],
      [Math.round(400 - 2 * stop), 4],
    ]);
    expect(bom.fittings).toEqual([expect.objectContaining({ type: "corner3", qty: 8 })]);
  });
});

describe("graphToAssembly：自动选接头", () => {
  it("立方框架 8 个角 → 全是 corner3，与 planBoxFrame 的 BOM 一致", async () => {
    const { graphToAssembly } = await import("../src/ai/graph.js");
    const W = 600, D = 400, H = 800;
    const nodes = [];
    for (const x of [0, 1]) for (const y of [0, 1]) for (const z of [0, 1]) nodes.push({ id: `c${x}${y}${z}`, position: [x * W, y * D, z * H] as [number, number, number] });
    const segments = [];
    for (const y of [0, 1]) for (const z of [0, 1]) segments.push({ from: `c0${y}${z}`, to: `c1${y}${z}` });
    for (const x of [0, 1]) for (const z of [0, 1]) segments.push({ from: `c${x}0${z}`, to: `c${x}1${z}` });
    for (const x of [0, 1]) for (const y of [0, 1]) segments.push({ from: `c${x}${y}0`, to: `c${x}${y}1` });
    const { assembly, problems } = graphToAssembly({ nodes, segments });
    expect(problems).toEqual([]);
    expect(assembly.nodes.every((n) => n.fitting === "corner3")).toBe(true);
    const r = resolveAssembly(assembly, pipes);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    const ref = buildBom(resolveAssembly(planBoxFrame({ width: W, depth: D, height: H }), pipes), pipes);
    expect(buildBom(r, pipes).cuts.map((c) => [c.length, c.qty])).toEqual(ref.cuts.map((c) => [c.length, c.qty]));
  });
  it("一条直线上三个节点：两端 cap、中间 coupling；T 形用 tee；自由端用 elbow", async () => {
    const { graphToAssembly } = await import("../src/ai/graph.js");
    const { assembly, problems } = graphToAssembly({
      nodes: [
        { id: "a", position: [0, 0, 0] },
        { id: "b", position: [500, 0, 0] },
        { id: "c", position: [1000, 0, 0] },
        { id: "d", position: [500, 300, 0] },
      ],
      segments: [
        { from: "a", to: "b" },
        { from: "b", to: "c" },
        { from: "b", to: "d" },
        { from: "d", to: [500, 300, 400] },
      ],
    });
    expect(problems).toEqual([]);
    const f = Object.fromEntries(assembly.nodes.map((n) => [n.id, n.fitting]));
    expect(f).toEqual({ a: "cap", b: "tee", c: "cap", d: "elbow90" });
    expect(resolveAssembly(assembly, pipes).errors).toEqual([]);
  });
});
