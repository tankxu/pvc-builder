import type { Manifold } from "manifold-3d";

/** Manifold → 二进制 STL（mm）。浏览器里直接做 Blob 下载，Node 里写文件。 */
export function manifoldToStl(m: Manifold, name = "pvc-builder"): Uint8Array {
  const mesh = m.getMesh();
  const np = mesh.numProp;
  const vp = mesh.vertProperties;
  const tv = mesh.triVerts;
  const nTri = tv.length / 3;
  const buf = new ArrayBuffer(84 + nTri * 50);
  const dv = new DataView(buf);
  const header = new TextEncoder().encode(name.slice(0, 79));
  new Uint8Array(buf, 0, 80).set(header);
  dv.setUint32(80, nTri, true);
  let off = 84;
  const v = (i: number, k: number) => vp[i * np + k];
  for (let t = 0; t < nTri; t++) {
    const a = tv[t * 3], b = tv[t * 3 + 1], c = tv[t * 3 + 2];
    const ax = v(a, 0), ay = v(a, 1), az = v(a, 2);
    const bx = v(b, 0), by = v(b, 1), bz = v(b, 2);
    const cx = v(c, 0), cy = v(c, 1), cz = v(c, 2);
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const wx = cx - ax, wy = cy - ay, wz = cz - az;
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    for (const f of [nx, ny, nz, ax, ay, az, bx, by, bz, cx, cy, cz]) {
      dv.setFloat32(off, f, true);
      off += 4;
    }
    dv.setUint16(off, 0, true);
    off += 2;
  }
  return new Uint8Array(buf);
}
