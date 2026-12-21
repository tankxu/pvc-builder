import { describe, expect, it } from "vitest";
import { PipeLibrary } from "../src/core/pipes.js";
import { FITTING_TYPES, type FittingTypeId } from "../src/core/fittings.js";
import { boresIntersect, generateFitting, eulerFromZ } from "../src/cad/fitting-geometry.js";
import { manifoldToStl } from "../src/cad/stl.js";
import { rotateEuler } from "../src/core/math.js";

const pipes = new PipeLibrary();
const pipe = pipes.get(pipes.defaultId);

describe("几何生成（manifold）", () => {
  it("eulerFromZ 能把 +Z 转到任意端口方向", () => {
    for (const t of Object.values(FITTING_TYPES))
      for (const p of t.ports) {
        const got = rotateEuler([0, 0, 1], eulerFromZ(p));
        expect(got[0]).toBeCloseTo(p[0], 6);
        expect(got[1]).toBeCloseTo(p[1], 6);
        expect(got[2]).toBeCloseTo(p[2], 6);
      }
  });

  it("所有接头类型的承口孔互不相交", async () => {
    for (const type of Object.keys(FITTING_TYPES) as FittingTypeId[]) {
      expect(await boresIntersect(pipe, type), type).toBe(false);
    }
  });

  it("90° 弯头：流形有效、体积合理、包围盒对", async () => {
    const g = await generateFitting(pipe, "elbow90");
    expect(g.manifold.status()).toBe("NoError");
    const bb = g.manifold.boundingBox();
    expect(bb.max[0]).toBeCloseTo(g.dims.portLength, 1);
    expect(bb.max[1]).toBeCloseTo(g.dims.portLength, 1);
    expect(bb.min[0]).toBeCloseTo(-g.dims.outerDiameter / 2, 1);
    // 体积应小于外轮廓实心体、大于零
    const ro = g.dims.outerDiameter / 2;
    const solidUpper = (4 / 3) * Math.PI * ro ** 3 + 2 * Math.PI * ro ** 2 * g.dims.portLength;
    expect(g.manifold.volume()).toBeGreaterThan(solidUpper * 0.2);
    expect(g.manifold.volume()).toBeLessThan(solidUpper);
    g.manifold.delete();
  });

  it("承口里能放进一根最大外径 + 间隙以内的管（圆柱与接头不相交）", async () => {
    const g = await generateFitting(pipe, "tee");
    const { Manifold } = await (await import("../src/cad/manifold.js")).getManifold();
    const pipeR = (pipe.od + pipe.odTol) / 2; // 最大外径的管，无间隙
    const probe = Manifold.cylinder(g.dims.socketDepth - 0.2, pipeR).translate([0, 0, g.dims.stop + 0.1]).rotate([0, 90, 0]); // 沿 +X
    const x = Manifold.intersection(g.manifold, probe);
    expect(x.volume()).toBeLessThan(1e-3);
    x.delete(); probe.delete(); g.manifold.delete();
  });

  it("三种风格 + 螺丝孔都能生成并导出 STL", async () => {
    for (const style of ["round", "angular", "ribbed"] as const) {
      const g = await generateFitting(pipe, "corner3", { style, screwHole: true });
      expect(g.manifold.status()).toBe("NoError");
      const stl = manifoldToStl(g.manifold);
      const nTri = new DataView(stl.buffer).getUint32(80, true);
      expect(stl.length).toBe(84 + nTri * 50);
      expect(nTri).toBeGreaterThan(500);
      g.manifold.delete();
    }
  });
});
