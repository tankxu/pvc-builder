import { z } from "zod";
import { maxOuterDiameter, innerDiameter, type PipeSpec } from "./pipes.js";

export type Vec3 = [number, number, number];

export const FITTING_TYPES = {
  elbow90: { label: "90° 弯头", ports: [[1, 0, 0], [0, 1, 0]] as Vec3[] },
  elbow45: { label: "45° 弯头", ports: [[1, 0, 0], [Math.SQRT1_2, Math.SQRT1_2, 0]] as Vec3[] },
  tee: { label: "三通", ports: [[1, 0, 0], [-1, 0, 0], [0, 1, 0]] as Vec3[] },
  cross: { label: "四通", ports: [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]] as Vec3[] },
  corner3: { label: "三向角", ports: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[] },
  corner4: { label: "四向角（侧出三通）", ports: [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[] },
  corner5: { label: "五向角", ports: [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1]] as Vec3[] },
  coupling: { label: "直通", ports: [[1, 0, 0], [-1, 0, 0]] as Vec3[] },
  cap: { label: "堵头", ports: [[1, 0, 0]] as Vec3[] },
} as const;
export type FittingTypeId = keyof typeof FITTING_TYPES;
export const FittingTypeIdSchema = z.enum(Object.keys(FITTING_TYPES) as [FittingTypeId, ...FittingTypeId[]]);
/** 节点上的接头：目录里的类型，或按实际管方向定制的 "custom"（端口方向任意，3D 打印什么角度都行） */
export const FittingRefSchema = z.union([FittingTypeIdSchema, z.literal("custom")]);
export type FittingRef = z.infer<typeof FittingRefSchema>;

/** 两个端口之间允许的最小夹角：再小承口孔就要挤到一起，接头会拉得很长 */
export const MIN_PORT_ANGLE_DEG = 15;

const q = (v: number) => Math.round(v * 100) / 100;
/** 自定义接头的几何签名：端口方向量化、排序后拼成的 key，用于 BOM 归并和 STL 文件名 */
export function portsSignature(ports: readonly Vec3[]): string {
  return ports
    .map((p) => p.map(q))
    .map((p) => p.join(","))
    .sort()
    .join("|");
}
export function customKey(ports: readonly Vec3[]): string {
  const sig = portsSignature(ports);
  let h = 2166136261;
  for (let i = 0; i < sig.length; i++) { h ^= sig.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return `custom-${ports.length}p-${h.toString(16).padStart(8, "0")}`;
}
/** 端口两两夹角（度），用于说明和校验 */
export function portAngles(ports: readonly Vec3[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < ports.length; i++)
    for (let j = i + 1; j < ports.length; j++) {
      const cos = Math.max(-1, Math.min(1, ports[i][0] * ports[j][0] + ports[i][1] * ports[j][1] + ports[i][2] * ports[j][2]));
      out.push(Math.round((Math.acos(cos) * 180) / Math.PI));
    }
  return out;
}
export function customLabel(ports: readonly Vec3[]): string {
  const angles = portAngles(ports);
  const uniq = [...new Set(angles)].sort((a, b) => a - b);
  return `自定义 ${ports.length} 口接头（${uniq.map((a) => `${a}°`).join("/")}）`;
}
/** 取接头的本地端口方向 */
export function portsOf(fitting: FittingRef, custom?: readonly Vec3[] | null): readonly Vec3[] {
  if (fitting === "custom") return custom ?? [];
  return FITTING_TYPES[fitting].ports;
}

export const FittingStyleSchema = z.enum(["round", "angular", "ribbed"]);
export type FittingStyle = z.infer<typeof FittingStyleSchema>;

/** 接头的打印/配合参数（都可配置；默认按 PETG、FDM 0.4 喷嘴经验值） */
export const FittingOptionsSchema = z.object({
  style: FittingStyleSchema.default("round"),
  /** 承口径向总间隙（直径上），默认 0.3 mm，试打后校正 */
  clearance: z.number().min(0).max(2).default(0.3),
  /** 承口壁厚 */
  wall: z.number().min(1.2).max(12).default(3.2),
  /** 承口深度，默认 1.2 × 外径；给绝对值可覆盖 */
  socketDepth: z.number().positive().optional(),
  /** 承口入口倒角 */
  chamfer: z.number().min(0).max(3).default(1),
  /** 是否留贯通内腔（省料、可穿线）；false 则中心实心 */
  passage: z.boolean().default(true),
  /** 每个承口留一个自攻螺丝孔 */
  screwHole: z.boolean().default(false),
  /** 自攻螺丝孔直径（M3 自攻在 PETG 上约 2.5） */
  screwHoleDiameter: z.number().positive().default(2.5),
});
export type FittingOptions = z.infer<typeof FittingOptionsSchema>;
export type FittingOptionsInput = z.input<typeof FittingOptionsSchema>;

/** 由管材 + 选项推出的几何尺寸（mm） */
export interface FittingDims {
  /** 承口孔径（直径） */
  boreDiameter: number;
  /** 承口外径 */
  outerDiameter: number;
  /** 承口深度 */
  socketDepth: number;
  /** 内腔直径（passage=true 时） */
  passageDiameter: number;
  /** 端口中心到承口底的距离 = 管端距节点中心的距离（BOM 用） */
  stop: number;
  /** 端口中心到承口口的距离 */
  portLength: number;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/**
 * 计算接头几何尺寸。stop 要保证各承口孔互不相交：
 * 相邻两孔夹角 θ 时，孔底至少离中心 r_i / tan(θ/2) 再留余量。
 */
export function computeFittingDims(pipe: PipeSpec, typeOrPorts: FittingTypeId | readonly Vec3[], opts: FittingOptions): FittingDims {
  const boreDiameter = r2(maxOuterDiameter(pipe) + opts.clearance);
  const outerDiameter = r2(boreDiameter + 2 * opts.wall);
  const socketDepth = r2(opts.socketDepth ?? Math.max(20, 1.2 * pipe.od));
  const passageDiameter = r2(Math.max(4, innerDiameter(pipe) - 1));
  const ri = boreDiameter / 2;
  const ro = outerDiameter / 2;
  let stop = ro + 2;
  const ports = typeof typeOrPorts === "string" ? FITTING_TYPES[typeOrPorts].ports : typeOrPorts;
  for (let i = 0; i < ports.length; i++) {
    for (let j = i + 1; j < ports.length; j++) {
      const cos = Math.max(-1, Math.min(1, ports[i][0] * ports[j][0] + ports[i][1] * ports[j][1] + ports[i][2] * ports[j][2]));
      const theta = Math.acos(cos);
      if (theta > Math.PI - 1e-6) continue; // 对穿，不相交
      stop = Math.max(stop, ri / Math.tan(theta / 2) + 2);
    }
  }
  stop = r2(stop);
  return { boreDiameter, outerDiameter, socketDepth, passageDiameter, stop, portLength: r2(stop + socketDepth) };
}

export function fittingLabel(type: FittingRef, custom?: readonly Vec3[] | null): string {
  return type === "custom" ? customLabel(custom ?? []) : FITTING_TYPES[type].label;
}
