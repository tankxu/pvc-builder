/** manifold → three.js 几何，按接头参数缓存；STL 下载 */
import * as THREE from "three";
import { buildPart, generateFitting, manifoldToStl } from "@pvc/core/cad";
import type { Assembly, Part, Vec3 } from "@pvc/core";
import { fittingKey, pipes } from "./model.ts";

const geomCache = new Map<string, Promise<THREE.BufferGeometry>>();
const stlCache = new Map<string, Promise<Uint8Array>>();

export function fittingGeometry(a: Assembly, specKey: string, ports: readonly Vec3[]): Promise<THREE.BufferGeometry> {
  const key = fittingKey(a, specKey);
  let p = geomCache.get(key);
  if (!p) {
    p = (async () => {
      const g = await generateFitting(pipes.get(a.pipe), ports, a.fitting);
      const mesh = g.manifold.getMesh();
      const np = mesh.numProp;
      const pos = new Float32Array((mesh.vertProperties.length / np) * 3);
      for (let i = 0, j = 0; i < mesh.vertProperties.length; i += np, j += 3) {
        pos[j] = mesh.vertProperties[i];
        pos[j + 1] = mesh.vertProperties[i + 1];
        pos[j + 2] = mesh.vertProperties[i + 2];
      }
      let geom = new THREE.BufferGeometry();
      geom.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geom.setIndex(new THREE.BufferAttribute(mesh.triVerts, 1));
      geom = geom.toNonIndexed();
      geom.computeVertexNormals();
      stlCache.set(key, Promise.resolve(manifoldToStl(g.manifold, key)));
      g.manifold.delete();
      return geom;
    })();
    geomCache.set(key, p);
  }
  return p;
}

export async function fittingStl(a: Assembly, specKey: string, ports: readonly Vec3[]): Promise<Uint8Array> {
  const key = fittingKey(a, specKey);
  if (!stlCache.has(key)) await fittingGeometry(a, specKey, ports);
  return stlCache.get(key)!;
}

export function downloadBytes(name: string, bytes: Uint8Array | string, mime = "application/octet-stream") {
  const blob = new Blob([bytes as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const el = document.createElement("a");
  el.href = url;
  el.download = name;
  document.body.appendChild(el);
  el.click();
  el.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- 自定义零件 ---------- */
export interface PartBuild { geometry: THREE.BufferGeometry; stl: Uint8Array; volumeCm3: number; size: [number, number, number]; problems: string[] }
const partCache = new Map<string, Promise<PartBuild>>();
export function partBuild(a: Assembly, part: Part): Promise<PartBuild> {
  const key = `${JSON.stringify({ ...part, placement: undefined, qty: undefined })}|${a.pipe}|${a.fitting.clearance}`;
  let p = partCache.get(key);
  if (!p) {
    p = (async () => {
      const g = await buildPart(part, pipes.get(a.pipe), a.fitting.clearance);
      const mesh = g.manifold.getMesh();
      const np = mesh.numProp;
      const pos = new Float32Array((mesh.vertProperties.length / np) * 3);
      for (let i = 0, j = 0; i < mesh.vertProperties.length; i += np, j += 3) { pos[j] = mesh.vertProperties[i]; pos[j + 1] = mesh.vertProperties[i + 1]; pos[j + 2] = mesh.vertProperties[i + 2]; }
      let geom = new THREE.BufferGeometry();
      geom.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geom.setIndex(new THREE.BufferAttribute(mesh.triVerts, 1));
      geom = geom.toNonIndexed();
      geom.computeVertexNormals();
      const stl = manifoldToStl(g.manifold, part.name);
      const size: [number, number, number] = [g.bbox.max[0] - g.bbox.min[0], g.bbox.max[1] - g.bbox.min[1], g.bbox.max[2] - g.bbox.min[2]];
      g.manifold.delete();
      return { geometry: geom, stl, volumeCm3: g.volumeCm3, size, problems: g.problems };
    })();
    partCache.set(key, p);
  }
  return p;
}
