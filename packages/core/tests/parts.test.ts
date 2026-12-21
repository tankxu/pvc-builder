import { describe, expect, it } from "vitest";
import { PipeLibrary } from "../src/core/pipes.js";
import { PartSchema, validatePartStatic } from "../src/core/parts.js";
import { buildPart } from "../src/cad/part-geometry.js";
import { manifoldToStl } from "../src/cad/stl.js";
import { parseAssembly } from "../src/core/assembly.js";
import { resolveAssembly } from "../src/core/assembly.js";
import { buildBom } from "../src/core/bom.js";

const pipes = new PipeLibrary();
const pipe = pipes.get(pipes.defaultId);

/** 门铰链：两个抱箍（一个夹门框竖管、一个夹门扇竖管）之间用销轴耳片连接 */
const hinge = PartSchema.parse({
  id: "hinge",
  name: "管对管铰链",
  description: "夹在门框竖管和门扇竖管上，销轴 M5 螺栓",
  qty: 2,
  printNotes: "PETG，平放打印，抱箍开口朝上",
  shapes: [
    { name: "clampA", kind: "pipeClamp", params: { width: 24, wall: 4, gap: 3 } },
    { name: "lugA", kind: "box", size: [16, 10, 24], translate: [-20, 0, 0] },
    { name: "pin", kind: "cylinder", params: { d: 5.4, h: 30 }, translate: [-26, 0, 0] },
  ],
  ops: [
    { name: "bodyA", op: "union", inputs: ["clampA", "lugA"] },
    { name: "hingeA", op: "difference", inputs: ["bodyA", "pin"] },
  ],
  result: "hingeA",
  placement: { position: [0, 0, 500], rotation: [0, 0, 0] },
});

describe("自定义打印零件", () => {
  it("静态校验：引用不存在 / 参数缺失能报出来", () => {
    const bad = PartSchema.parse({ id: "x", name: "坏零件", shapes: [{ name: "a", kind: "cylinder", params: { d: 10 } }], ops: [{ name: "u", op: "union", inputs: ["a", "nope"] }], result: "zzz" });
    const p = validatePartStatic(bad);
    expect(p.some((x) => x.includes("nope"))).toBe(true);
    expect(p.some((x) => x.includes("zzz"))).toBe(true);
    expect(p.some((x) => x.includes("参数"))).toBe(true);
  });
  it("铰链能渲染成有效实体并导出 STL，抱箍内径贴合管外径", async () => {
    const g = await buildPart(hinge, pipe, 0.3);
    expect(g.problems).toEqual([]);
    expect(g.volumeCm3).toBeGreaterThan(5);
    expect(g.bbox.max[2] - g.bbox.min[2]).toBeCloseTo(24, 0);
    const stl = manifoldToStl(g.manifold);
    expect(stl.length).toBeGreaterThan(84 + 200 * 50);
    // 抱箍内孔：半径 = (22.15 + 0.3)/2 ≈ 11.23 → 一根 Ø22.15 的管不应与零件相交
    const { Manifold } = await (await import("../src/cad/manifold.js")).getManifold();
    const probe = Manifold.cylinder(40, 22.15 / 2, 22.15 / 2, 0, true);
    const x = Manifold.intersection(g.manifold, probe);
    expect(x.volume()).toBeLessThan(1e-3);
    x.delete(); probe.delete(); g.manifold.delete();
  });
  it("零件进入装配与 BOM", () => {
    const asm = parseAssembly({ version: 1, pipe: pipe.id, nodes: [], segments: [], parts: [hinge] });
    const bom = buildBom(resolveAssembly(asm, pipes), pipes);
    expect(bom.parts).toHaveLength(1);
    expect(bom.parts[0]).toMatchObject({ name: "管对管铰链", qty: 2, placed: true });
  });
});
