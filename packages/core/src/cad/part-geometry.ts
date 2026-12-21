/** 把 Part 描述渲染成 manifold 实体 */
import type { Manifold } from "manifold-3d";
import { getManifold, inscribedRadiusFix } from "./manifold.js";
import { MAX_PART_SIZE_MM, validatePartStatic, type Part, type Shape } from "../core/parts.js";
import type { PipeSpec } from "../core/pipes.js";
import { maxOuterDiameter } from "../core/pipes.js";

export interface PartGeometry {
  manifold: Manifold;
  volumeCm3: number;
  bbox: { min: [number, number, number]; max: [number, number, number] };
  problems: string[];
}

export async function buildPart(part: Part, pipe: PipeSpec, clearance = 0.3): Promise<PartGeometry> {
  const problems = validatePartStatic(part);
  if (problems.length) throw new Error(problems.join("；"));
  const { Manifold } = await getManifold();
  const made = new Map<string, Manifold>();
  const trash: Manifold[] = [];
  const keep = (m: Manifold) => (trash.push(m), m);
  const place = (m: Manifold, rot: [number, number, number], tr: [number, number, number]) => {
    const r = keep(m.rotate(rot));
    return keep(r.translate(tr));
  };
  const boreR = inscribedRadiusFix((maxOuterDiameter(pipe) + clearance) / 2);

  const prim = (s: Shape): Manifold => {
    const p = s.params;
    switch (s.kind) {
      case "box": return keep(Manifold.cube(s.size!, true));
      case "wedge": {
        // 直角三棱柱：底面在 z=-h/2，斜面从 (+x, 顶) 到 (-x, 底)。用 cube 与旋转过的半空间相交近似：hull 六个点
        const [x, y, z] = s.size!;
        return keep(Manifold.hull([[-x / 2, -y / 2, -z / 2], [x / 2, -y / 2, -z / 2], [x / 2, -y / 2, z / 2], [-x / 2, y / 2, -z / 2], [x / 2, y / 2, -z / 2], [x / 2, y / 2, z / 2]]));
      }
      case "cylinder": return keep(Manifold.cylinder(p.h, p.d / 2, (p.d2 ?? p.d) / 2, 0, true));
      case "sphere": return keep(Manifold.sphere(p.d / 2));
      case "tube": {
        const outer = keep(Manifold.cylinder(p.h, p.od / 2, p.od / 2, 0, true));
        const inner = keep(Manifold.cylinder(p.h + 2, inscribedRadiusFix(p.id / 2), inscribedRadiusFix(p.id / 2), 0, true));
        return keep(outer.subtract(inner));
      }
      case "pipeClamp": {
        // 抱箍：内径 = 管外径 + 间隙；gap > 0 时在 +X 侧开口（可做卡扣式 / 螺丝夹紧）
        const ro = boreR + p.wall;
        const outer = keep(Manifold.cylinder(p.width, ro, ro, 0, true));
        const inner = keep(Manifold.cylinder(p.width + 2, boreR, boreR, 0, true));
        let ring = keep(outer.subtract(inner));
        if (p.gap && p.gap > 0) {
          const slot = keep(Manifold.cube([ro + 1, p.gap, p.width + 2], true).translate([(ro + 1) / 2, 0, 0]));
          ring = keep(ring.subtract(slot));
        }
        return ring;
      }
      case "socket": {
        // 管端承口：外筒 + 底，口朝 +Z，底在 z=-depth/2 - floor
        const floor = p.floor ?? p.wall;
        const h = p.depth + floor;
        const ro = boreR + p.wall;
        const outer = keep(Manifold.cylinder(h, ro, ro, 0, true));
        const bore = keep(Manifold.cylinder(p.depth + 1, boreR, boreR, 0, false).translate([0, 0, -h / 2 + floor]));
        return keep(outer.subtract(bore));
      }
    }
  };

  for (const s of part.shapes) made.set(s.name, place(prim(s), s.rotate, s.translate));
  for (const o of part.ops) {
    const ins = o.inputs.map((n) => made.get(n)!);
    let m: Manifold;
    if (o.op === "union") m = keep(Manifold.union(ins));
    else if (o.op === "intersection") m = keep(Manifold.intersection(ins));
    else if (o.op === "hull") m = keep(Manifold.hull(ins));
    else m = keep(Manifold.difference(ins[0], ins.length > 1 ? keep(Manifold.union(ins.slice(1))) : keep(Manifold.cube([0.001, 0.001, 0.001]))));
    made.set(o.name, place(m, o.rotate, o.translate));
  }
  const result = made.get(part.result)!;
  const final = result.translate([0, 0, 0]); // 复制一份，便于释放中间体
  for (const m of trash) if (m !== final) m.delete();
  const bb = final.boundingBox();
  const size = [bb.max[0] - bb.min[0], bb.max[1] - bb.min[1], bb.max[2] - bb.min[2]];
  const issues: string[] = [];
  if (final.status() !== "NoError") issues.push(`几何无效：${final.status()}`);
  if (final.isEmpty() || final.volume() < 50) issues.push("零件体积为零或过小（布尔运算结果为空？）");
  if (Math.max(...size) > MAX_PART_SIZE_MM) issues.push(`零件尺寸 ${size.map((v) => v.toFixed(0)).join("×")} mm 超过打印范围 ${MAX_PART_SIZE_MM} mm`);
  return { manifold: final, volumeCm3: final.volume() / 1000, bbox: { min: bb.min as [number, number, number], max: bb.max as [number, number, number] }, problems: issues };
}
