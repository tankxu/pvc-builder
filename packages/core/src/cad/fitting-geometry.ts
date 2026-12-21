import type { Manifold, ManifoldToplevel } from "manifold-3d";
import { getManifold, inscribedRadiusFix } from "./manifold.js";
import {
  FITTING_TYPES,
  FittingOptionsSchema,
  computeFittingDims,
  type FittingDims,
  type FittingOptions,
  type FittingOptionsInput,
  type FittingTypeId,
  type Vec3,
} from "../core/fittings.js";

/** 接头规格：目录类型 id，或任意一组端口方向（自定义接头） */
export type FittingSpec = FittingTypeId | readonly Vec3[];
const specPorts = (spec: FittingSpec): readonly Vec3[] => (typeof spec === "string" ? FITTING_TYPES[spec].ports : spec.map((p) => normalize(p)));
import type { PipeSpec } from "../core/pipes.js";
import { angleBetween, cross, length, normalize, scale, add } from "../core/math.js";

export interface FittingGeometry {
  manifold: Manifold;
  dims: FittingDims;
  type: FittingTypeId | "custom";
  ports: readonly Vec3[];
  pipe: PipeSpec;
  options: FittingOptions;
}

/** 方向 → 欧拉角（度），把 +Z 转到 dir。manifold.rotate 依次绕 X、Y、Z。 */
export function eulerFromZ(dir: Vec3): Vec3 {
  const d = normalize(dir);
  const theta = (Math.acos(Math.max(-1, Math.min(1, d[2]))) * 180) / Math.PI;
  const phi = (Math.atan2(d[1], d[0]) * 180) / Math.PI;
  return [0, theta, phi];
}

/** 沿 dir 放一个 +Z 方向建的体 */
function along(m: Manifold, dir: Vec3): Manifold {
  const [rx, ry, rz] = eulerFromZ(dir);
  return m.rotate([rx, ry, rz]);
}

/** 任取一个与 dir 垂直的单位向量 */
function perpendicular(dir: Vec3): Vec3 {
  const d = normalize(dir);
  const ref: Vec3 = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  return normalize(cross(d, ref));
}

/**
 * 通用接头生成：中心体 + 每个端口一个承口；再减去承口孔、入口倒角、内腔、螺丝孔。
 * 所有 Manifold 中间体都要 delete（wasm 没有 GC）。
 */
export async function generateFitting(
  pipe: PipeSpec,
  spec: FittingSpec,
  optionsInput: FittingOptionsInput = {},
): Promise<FittingGeometry> {
  const options = FittingOptionsSchema.parse(optionsInput);
  const ports = specPorts(spec);
  const dims = computeFittingDims(pipe, ports, options);
  const wasm = await getManifold();
  const { Manifold } = wasm;
  const ro = dims.outerDiameter / 2;
  const ri = inscribedRadiusFix(dims.boreDiameter / 2);
  const rp = inscribedRadiusFix(dims.passageDiameter / 2);
  const L = dims.portLength;
  const depth = dims.socketDepth;
  const stop = dims.stop;
  const c = options.chamfer;
  const trash: Manifold[] = [];
  const keep = <T extends Manifold>(m: T): T => (trash.push(m), m);

  // ---- 正体 ----
  const solids: Manifold[] = [];
  if (options.style === "angular") {
    solids.push(keep(Manifold.cube([2 * ro, 2 * ro, 2 * ro], true)));
    for (const p of ports) {
      const box = keep(Manifold.cube([2 * ro, 2 * ro, L], false)).translate([-ro, -ro, 0]);
      keep(box);
      solids.push(keep(along(box, p)));
    }
  } else {
    solids.push(keep(Manifold.sphere(ro)));
    for (const p of ports) {
      // 承口外圆柱，末端 c 倒角
      const body = keep(Manifold.cylinder(Math.max(L - c, 1), ro));
      const tip = c > 0 ? keep(Manifold.cylinder(c, ro, ro - c).translate([0, 0, L - c])) : null;
      const port = tip ? keep(body.add(tip)) : body;
      solids.push(keep(along(port, p)));
    }
    if (options.style === "ribbed") {
      // 相邻端口间加三角加强筋（薄板 hull）
      const t = Math.max(2, options.wall * 0.8);
      const reach = stop + depth * 0.6;
      for (let i = 0; i < ports.length; i++)
        for (let j = i + 1; j < ports.length; j++) {
          const ang = angleBetween(ports[i], ports[j]);
          if (ang > Math.PI - 1e-6) continue;
          const n = normalize(cross(ports[i], ports[j]));
          const a = scale(normalize(ports[i]), reach);
          const b = scale(normalize(ports[j]), reach);
          const off = scale(n, t / 2);
          const pts: Vec3[] = [];
          for (const base of [[0, 0, 0] as Vec3, a, b]) {
            pts.push(add(base, off), add(base, scale(off, -1)));
          }
          solids.push(keep(Manifold.hull(pts)));
        }
    }
  }
  let solid = keep(Manifold.union(solids));

  // ---- 负体 ----
  const cuts: Manifold[] = [];
  for (const p of ports) {
    // 承口孔：从 stop 到 L，再多出 1 mm 保证切穿
    cuts.push(keep(along(keep(Manifold.cylinder(depth + 1, ri).translate([0, 0, stop])), p)));
    if (c > 0) {
      cuts.push(keep(along(keep(Manifold.cylinder(c + 0.01, ri, ri + c).translate([0, 0, L - c])), p)));
    }
    if (options.passage) {
      cuts.push(keep(along(keep(Manifold.cylinder(stop + 0.5, rp)), p)));
    }
    if (options.screwHole) {
      const perp = perpendicular(p);
      const hole = keep(Manifold.cylinder(ro + 1, inscribedRadiusFix(options.screwHoleDiameter / 2)));
      const placed = keep(along(hole, perp)).translate(scale(normalize(p), stop + depth / 2));
      cuts.push(keep(placed));
    }
  }
  if (options.passage && ports.length > 1) {
    cuts.push(keep(Manifold.sphere(rp)));
  }
  const result = Manifold.difference(solid, keep(Manifold.union(cuts)));
  for (const m of trash) if (m !== result) m.delete();
  return { manifold: result, dims, type: typeof spec === "string" ? spec : "custom", ports, pipe, options };
}

/** 检查各承口孔互不相交（用于测试 stop 的计算） */
export async function boresIntersect(pipe: PipeSpec, spec: FittingSpec, optionsInput: FittingOptionsInput = {}): Promise<boolean> {
  const options = FittingOptionsSchema.parse(optionsInput);
  const ports = specPorts(spec);
  const dims = computeFittingDims(pipe, ports, options);
  const { Manifold } = await getManifold();
  const ri = dims.boreDiameter / 2;
  const bores = ports.map((p) => along(Manifold.cylinder(dims.socketDepth + 1, ri).translate([0, 0, dims.stop]), p));
  let hit = false;
  for (let i = 0; i < bores.length && !hit; i++)
    for (let j = i + 1; j < bores.length && !hit; j++) {
      const x = Manifold.intersection(bores[i], bores[j]);
      hit = x.volume() > 1e-3;
      x.delete();
    }
  bores.forEach((b) => b.delete());
  return hit;
}

export { getManifold, type ManifoldToplevel };
export { length as _vlen };
