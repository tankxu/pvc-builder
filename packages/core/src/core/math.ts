import type { Vec3 } from "./fittings.js";

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const normalize = (a: Vec3): Vec3 => {
  const l = length(a);
  if (l < 1e-12) throw new Error("zero-length vector");
  return scale(a, 1 / l);
};
export const angleBetween = (a: Vec3, b: Vec3): number =>
  Math.acos(Math.max(-1, Math.min(1, dot(normalize(a), normalize(b)))));

const DEG = Math.PI / 180;

/**
 * 欧拉角（度，依次绕 X、Y、Z 旋转，与 manifold 的 rotate 约定一致）作用于向量。
 */
export function rotateEuler(v: Vec3, euler: Vec3): Vec3 {
  let [x, y, z] = v;
  const [ax, ay, az] = euler.map((d) => d * DEG) as Vec3;
  // X
  [y, z] = [y * Math.cos(ax) - z * Math.sin(ax), y * Math.sin(ax) + z * Math.cos(ax)];
  // Y
  [x, z] = [x * Math.cos(ay) + z * Math.sin(ay), -x * Math.sin(ay) + z * Math.cos(ay)];
  // Z
  [x, y] = [x * Math.cos(az) - y * Math.sin(az), x * Math.sin(az) + y * Math.cos(az)];
  return [clean(x), clean(y), clean(z)];
}

const clean = (x: number) => (Math.abs(x) < 1e-9 ? 0 : x);

/** 立方体旋转群的 24 个元素，用 90° 倍数欧拉角表示（有重复无妨） */
export const CUBE_ROTATIONS: Vec3[] = (() => {
  const seen = new Map<string, Vec3>();
  const steps = [0, 90, 180, 270];
  for (const x of steps)
    for (const y of steps)
      for (const z of steps) {
        const e: Vec3 = [x, y, z];
        const key = [rotateEuler([1, 0, 0], e), rotateEuler([0, 1, 0], e), rotateEuler([0, 0, 1], e)]
          .flat()
          .map((n) => Math.round(n))
          .join(",");
        if (!seen.has(key)) seen.set(key, e);
      }
  return [...seen.values()];
})();

/**
 * 在 24 个立方体旋转里找一个，把 localDirs 这组方向（无序）旋到 desiredDirs。
 * 找不到返回 null（例如要求的方向集合本身就不是该接头能做到的）。
 */
export function findCubeRotation(localDirs: Vec3[], desiredDirs: Vec3[]): Vec3 | null {
  if (localDirs.length !== desiredDirs.length) return null;
  const want = desiredDirs.map((d) => normalize(d));
  for (const e of CUBE_ROTATIONS) {
    const got = localDirs.map((d) => rotateEuler(d, e));
    const ok = want.every((w) => got.some((g) => angleBetween(w, g) < 1e-6));
    if (ok) return e;
  }
  return null;
}
