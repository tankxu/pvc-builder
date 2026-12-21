import { describe, expect, it } from "vitest";
import { PipeLibrary } from "../src/core/pipes.js";
import { resolveAssembly } from "../src/core/assembly.js";
import { buildBom } from "../src/core/bom.js";
import { graphToAssembly } from "../src/ai/graph.js";
import { generateFitting, boresIntersect } from "../src/cad/fitting-geometry.js";
import { manifoldToStl } from "../src/cad/stl.js";
import { setNodeFitting } from "../src/core/edit.js";

const pipes = new PipeLibrary();
const pipe = pipes.get(pipes.defaultId);

describe("自定义接头（任意角度）", () => {
  it("人字屋顶：屋脊到墙顶的斜管 → 自动生成自定义接头，解算无错", async () => {
    // 两堵墙顶 (0,0,1000) (0,600,1000)，屋脊 (0,300,1400)，屋脊沿 X 延伸到 (1500,300,1400)
    const { assembly, problems } = graphToAssembly({
      nodes: [
        { id: "wa", position: [0, 0, 1000] }, { id: "wb", position: [0, 600, 1000] }, { id: "r0", position: [0, 300, 1400] },
        { id: "wc", position: [1500, 0, 1000] }, { id: "wd", position: [1500, 600, 1000] }, { id: "r1", position: [1500, 300, 1400] },
        { id: "fa", position: [0, 0, 0] }, { id: "fb", position: [0, 600, 0] }, { id: "fc", position: [1500, 0, 0] }, { id: "fd", position: [1500, 600, 0] },
      ],
      segments: [
        { from: "wa", to: "r0" }, { from: "wb", to: "r0" }, { from: "wc", to: "r1" }, { from: "wd", to: "r1" }, { from: "r0", to: "r1" },
        { from: "wa", to: "wb" }, { from: "wc", to: "wd" }, { from: "wa", to: "wc" }, { from: "wb", to: "wd" },
        { from: "fa", to: "wa" }, { from: "fb", to: "wb" }, { from: "fc", to: "wc" }, { from: "fd", to: "wd" },
      ],
    });
    expect(problems).toEqual([]);
    const byId = Object.fromEntries(assembly.nodes.map((n) => [n.id, n]));
    expect(byId.r0.fitting).toBe("custom");
    expect(byId.r0.ports).toHaveLength(3);
    expect(byId.wa.fitting).toBe("custom"); // 墙顶：竖、横、沿墙 + 斜向屋脊 = 4 口
    expect(byId.wa.ports).toHaveLength(4);
    expect(byId.fa.fitting).toBe("cap");
    const r = resolveAssembly(assembly, pipes);
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    const bom = buildBom(r, pipes);
    // 两个屋脊端接头几何相同（镜像除外）→ 应归并；至少有自定义行
    const custom = bom.fittings.filter((f) => f.type === "custom");
    expect(custom.length).toBeGreaterThan(0);
    expect(custom.every((f) => f.file.startsWith("custom-"))).toBe(true);
    const ridge = bom.fittings.find((f) => f.nodes.includes("r0"));
    expect(ridge?.angles.length).toBe(3);
  });

  it("自定义 3 口接头能生成有效 STL，承口孔互不相交", async () => {
    const ports: [number, number, number][] = [[1, 0, 0], [0, 0.6, -0.8], [0, -0.6, -0.8]];
    expect(await boresIntersect(pipe, ports)).toBe(false);
    const g = await generateFitting(pipe, ports);
    expect(g.manifold.status()).toBe("NoError");
    expect(g.type).toBe("custom");
    const stl = manifoldToStl(g.manifold);
    expect(stl.length).toBeGreaterThan(84 + 500 * 50);
    g.manifold.delete();
  });

  it("夹角太小会被拒绝", () => {
    const { problems } = graphToAssembly({
      nodes: [{ id: "a", position: [0, 0, 0] }, { id: "b", position: [1000, 0, 0] }, { id: "c", position: [1000, 100, 0] }],
      segments: [{ from: "a", to: "b" }, { from: "a", to: "c" }],
    });
    expect(problems.some((p) => p.includes("夹角"))).toBe(true);
  });

  it("把目录件改成自定义：端口 = 已接的管方向", () => {
    const { assembly } = graphToAssembly({
      nodes: [{ id: "a", position: [0, 0, 0] }, { id: "b", position: [500, 0, 0] }, { id: "c", position: [0, 500, 0] }],
      segments: [{ from: "a", to: "b" }, { from: "a", to: "c" }],
    });
    expect(assembly.nodes.find((n) => n.id === "a")!.fitting).toBe("elbow90");
    const r = setNodeFitting(assembly, "a", "custom");
    expect(r.error).toBeUndefined();
    const a = r.assembly.nodes.find((n) => n.id === "a")!;
    expect(a.fitting).toBe("custom");
    expect(a.ports).toHaveLength(2);
    expect(resolveAssembly(r.assembly, pipes).warnings).toEqual([]);
  });
});
