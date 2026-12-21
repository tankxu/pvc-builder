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

/* ---------- 缩略图：离屏渲染几何 → PNG dataURL ---------- */
let thumbRenderer: THREE.WebGLRenderer | null = null;
const thumbCache = new Map<string, string>();
export function geometryThumbnail(key: string, geometry: THREE.BufferGeometry, color: string, size = 144): string {
  const cacheKey = `${key}|${color}|${size}`;
  const hit = thumbCache.get(cacheKey);
  if (hit) return hit;
  if (!thumbRenderer) {
    thumbRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    thumbRenderer.setPixelRatio(1);
    thumbRenderer.setClearColor(0x000000, 0);
  }
  const r = thumbRenderer;
  r.setSize(size, size, false);
  const scene = new THREE.Scene();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05 }));
  // 以包围盒中心为原点，等轴测视角
  geometry.computeBoundingBox();
  const bb = geometry.boundingBox!;
  const center = bb.getCenter(new THREE.Vector3());
  const radius = bb.getSize(new THREE.Vector3()).length() / 2;
  mesh.position.copy(center).negate();
  scene.add(mesh);
  scene.add(new THREE.AmbientLight(0xffffff, 0.75));
  const key1 = new THREE.DirectionalLight(0xffffff, 1.3); key1.position.set(1, 1.6, 1.2); scene.add(key1);
  const fill = new THREE.DirectionalLight(0xffffff, 0.45); fill.position.set(-1.2, 0.4, -0.8); scene.add(fill);
  const cam = new THREE.OrthographicCamera(-radius, radius, radius, -radius, 0.1, radius * 10);
  // 我们的 Z 向上：把相机放在 (+x, -y, +z) 方向，up 设为 Z
  cam.up.set(0, 0, 1);
  cam.position.set(radius * 2.2, -radius * 2.6, radius * 1.9);
  cam.lookAt(0, 0, 0);
  cam.zoom = 0.92;
  cam.updateProjectionMatrix();
  r.render(scene, cam);
  const url = r.domElement.toDataURL("image/png");
  mesh.material.dispose();
  thumbCache.set(cacheKey, url);
  return url;
}
