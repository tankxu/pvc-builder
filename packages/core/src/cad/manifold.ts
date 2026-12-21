import Module, { type ManifoldToplevel } from "manifold-3d";

let instance: Promise<ManifoldToplevel> | null = null;
let locateFile: (() => string) | undefined;

/** 浏览器打包时要告诉 Emscripten 去哪取 manifold.wasm（Vite：import url from "manifold-3d/manifold.wasm?url"） */
export function configureManifold(opts: { locateFile?: () => string }): void {
  locateFile = opts.locateFile;
}

/** 圆周分段数：96 段时内切多边形的径向误差 < 0.01 mm（Ø22） */
export const CIRCLE_SEGMENTS = 96;

/** manifold wasm 单例（浏览器和 Node 共用） */
export function getManifold(): Promise<ManifoldToplevel> {
  if (!instance) {
    instance = Module(locateFile ? { locateFile } : undefined).then((m) => {
      m.setup();
      m.setCircularSegments(CIRCLE_SEGMENTS);
      return m;
    });
  }
  return instance;
}

/** 内切多边形半径修正：让孔的“最小直径”等于目标值 */
export function inscribedRadiusFix(r: number, segments = CIRCLE_SEGMENTS): number {
  return r / Math.cos(Math.PI / segments);
}
