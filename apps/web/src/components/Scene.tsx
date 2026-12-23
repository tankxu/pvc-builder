import { useEffect, useMemo, useState } from "react";
import { Canvas, useThree, type ThreeEvent } from "@react-three/fiber";
import { OrbitControls, Grid, GizmoHelper, useGizmoContext } from "@react-three/drei";
import * as THREE from "three";
import { worldPorts, type Assembly, type Part, type ResolvedAssembly, type Vec3 } from "@pvc/core";
import { fittingGeometry, partBuild } from "../geometry.ts";
import { fittingDims, nodeSpec, pipes, usedPorts } from "../model.ts";
import type { Selection } from "../App.tsx";

const PIPE_COLOR = "#4f9ee0";
const SELECTED = "#f59e0b";
const PORT_FREE = "#22c55e";
const THEMES = {
  dark: { bg: "#0b0d10", fitting: "#e7e3dc", cell: "#1f242c", section: "#2d343f", fog: "#0b0d10" },
  light: { bg: "#eef1f5", fitting: "#f4f1ea", cell: "#d6dbe3", section: "#b9c1cc", fog: "#eef1f5" },
} as const;
type ThemeName = keyof typeof THEMES;

/** 我们的欧拉角是依次绕世界 X、Y、Z 旋转 → 矩阵 Rz·Ry·Rx */
function quatFromEuler(e: Vec3): THREE.Quaternion {
  const d = Math.PI / 180;
  const m = new THREE.Matrix4()
    .makeRotationZ(e[2] * d)
    .multiply(new THREE.Matrix4().makeRotationY(e[1] * d))
    .multiply(new THREE.Matrix4().makeRotationX(e[0] * d));
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

function useFittingGeometry(a: Assembly, specKey: string, ports: readonly Vec3[]): THREE.BufferGeometry | null {
  const [geom, setGeom] = useState<THREE.BufferGeometry | null>(null);
  const key = `${specKey}|${a.pipe}|${JSON.stringify(a.fitting)}`;
  useEffect(() => {
    let alive = true;
    setGeom(null);
    fittingGeometry(a, specKey, ports).then((g) => alive && setGeom(g)).catch((e) => console.error(e));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return geom;
}

function FittingMesh({ a, node, selected, onSelect, onSelectPort, showPorts, fittingColor }: {
  fittingColor: string;
  a: Assembly;
  node: Assembly["nodes"][number];
  selected: boolean;
  showPorts: boolean;
  onSelect: () => void;
  onSelectPort: (port: number) => void;
}) {
  const spec = nodeSpec(node);
  const geom = useFittingGeometry(a, spec.key, spec.ports);
  const quat = useMemo(() => quatFromEuler(node.rotation), [node.rotation]);
  const dims = fittingDims(a, spec.ports);
  const used = usedPorts(a);
  const ports = worldPorts(node);
  const r = dims.outerDiameter / 2;
  return (
    <group position={node.position}>
      <group quaternion={quat}>
        {geom ? (
          <mesh
            geometry={geom}
            onClick={(e: ThreeEvent<MouseEvent>) => {
              e.stopPropagation();
              onSelect();
            }}
          >
            <meshStandardMaterial color={selected ? SELECTED : fittingColor} roughness={0.55} metalness={0.05} />
          </mesh>
        ) : (
          <mesh onClick={(e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onSelect(); }}>
            <sphereGeometry args={[r, 24, 16]} />
            <meshStandardMaterial color={selected ? SELECTED : fittingColor} wireframe />
          </mesh>
        )}
      </group>
      {showPorts &&
        ports.map((d, i) => {
          const free = !used.has(`${node.id}#${i}`);
          if (!free) return null;
          const p: Vec3 = [d[0] * (dims.portLength + 6), d[1] * (dims.portLength + 6), d[2] * (dims.portLength + 6)];
          return (
            <mesh
              key={i}
              position={p}
              onClick={(e: ThreeEvent<MouseEvent>) => {
                e.stopPropagation();
                onSelectPort(i);
              }}
            >
              <sphereGeometry args={[5, 16, 12]} />
              <meshStandardMaterial color={PORT_FREE} emissive={PORT_FREE} emissiveIntensity={0.4} />
            </mesh>
          );
        })}
    </group>
  );
}

const PART_COLOR = "#f0b35a";
function PartMesh({ a, part }: { a: Assembly; part: Part }) {
  const [geom, setGeom] = useState<THREE.BufferGeometry | null>(null);
  const key = JSON.stringify({ ...part, qty: undefined }) + a.pipe + a.fitting.clearance;
  useEffect(() => {
    let alive = true;
    setGeom(null);
    partBuild(a, part).then((b) => alive && setGeom(b.geometry)).catch((e) => console.error("part build failed", part.id, e));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!part.placement || !geom) return null;
  const quat = quatFromEuler(part.placement.rotation);
  return (
    <group position={part.placement.position} quaternion={quat}>
      <mesh geometry={geom}><meshStandardMaterial color={PART_COLOR} roughness={0.6} /></mesh>
    </group>
  );
}

function PipeMesh({ from, to, radius, selected, onSelect }: { from: Vec3; to: Vec3; radius: number; selected: boolean; onSelect: () => void }) {
  const { position, quaternion, length } = useMemo(() => {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const dir = b.clone().sub(a);
    const length = dir.length();
    const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    return { position: a.clone().add(b).multiplyScalar(0.5), quaternion, length };
  }, [from, to]);
  if (length <= 0) return null;
  return (
    <mesh position={position} quaternion={quaternion} onClick={(e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onSelect(); }}>
      <cylinderGeometry args={[radius, radius, length, 32]} />
      <meshStandardMaterial color={selected ? SELECTED : PIPE_COLOR} roughness={0.4} />
    </mesh>
  );
}

/* ---------- 自绘坐标轴小部件 ---------- */
const AXES: { label: string; dir: [number, number, number]; color: string }[] = [
  { label: "X", dir: [1, 0, 0], color: "#e5484d" },
  { label: "Y", dir: [0, 0, -1], color: "#30a46c" }, // 我们的 +Y = three 的 -Z（世界绕 X 转了 -90°）
  { label: "Z", dir: [0, 1, 0], color: "#4f9ee0" },
];
const labelTextureCache = new Map<string, THREE.CanvasTexture>();
function labelTexture(text: string, color: string): THREE.CanvasTexture {
  const key = `${text}|${color}`;
  let tex = labelTextureCache.get(key);
  if (tex) return tex;
  const size = 128;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d")!;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.font = `700 ${size * 0.5}px -apple-system, "SF Pro Text", "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  // 用字形的实际边界居中，而不是靠 baseline 猜
  const m = ctx.measureText(text);
  const h = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  ctx.fillText(text, size / 2, size / 2 + h / 2 - m.actualBoundingBoxDescent);
  tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  labelTextureCache.set(key, tex);
  return tex;
}
function AxesGizmo({ dark }: { dark: boolean }) {
  const { tweenCamera } = useGizmoContext();
  return (
    <group scale={40}>
      {AXES.map((a) => {
        const d = new THREE.Vector3(...a.dir);
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d);
        return (
          <group key={a.label}>
            <mesh position={d.clone().multiplyScalar(0.38)} quaternion={q}>
              <cylinderGeometry args={[0.035, 0.035, 0.76, 12]} />
              <meshBasicMaterial color={a.color} />
            </mesh>
            <sprite position={d.clone().multiplyScalar(0.98)} scale={[0.52, 0.52, 1]} onClick={(e) => { e.stopPropagation(); tweenCamera(d); }} onPointerOver={() => (document.body.style.cursor = "pointer")} onPointerOut={() => (document.body.style.cursor = "")}>
              <spriteMaterial map={labelTexture(a.label, a.color)} transparent depthTest={false} />
            </sprite>
            <mesh position={d.clone().multiplyScalar(-0.8)} onClick={(e) => { e.stopPropagation(); tweenCamera(d.clone().negate()); }}>
              <sphereGeometry args={[0.1, 16, 12]} />
              <meshBasicMaterial color={a.color} transparent opacity={dark ? 0.45 : 0.35} />
            </mesh>
          </group>
        );
      })}
      <mesh>
        <sphereGeometry args={[0.07, 16, 12]} />
        <meshBasicMaterial color={dark ? "#9aa4b2" : "#6b7280"} />
      </mesh>
    </group>
  );
}

/** 场景尺度变化时同步相机的裁剪面（Canvas 的 camera 参数只在创建时生效） */
function CameraRange({ extent }: { extent: number }) {
  const camera = useThree((s) => s.camera);
  useEffect(() => {
    if (!("isPerspectiveCamera" in camera)) return;
    camera.near = 2;
    camera.far = Math.max(100000, extent * 50);
    camera.updateProjectionMatrix();
  }, [camera, extent]);
  return null;
}

export function Scene({ assembly, resolved, selection, onSelect, theme, compact = false }: {
  assembly: Assembly;
  resolved: ResolvedAssembly;
  selection: Selection;
  onSelect: (s: Selection) => void;
  theme: ThemeName;
  compact?: boolean;
}) {
  const T = THEMES[theme];
  const pipe = pipes.get(assembly.pipe);
  const radius = pipe.od / 2;
  // 场景尺度：决定相机初始位置和网格大小
  const extent = useMemo(() => {
    let m = 300;
    for (const n of assembly.nodes) m = Math.max(m, ...n.position.map(Math.abs));
    for (const s of assembly.segments) for (const e of [s.from, s.to]) if ("free" in e) m = Math.max(m, ...e.free.map(Math.abs));
    return m;
  }, [assembly]);
  // 地面网格放在结构最低点之下：轴线在 z=0 时管身会穿过 z=0 平面，网格线和管面深度打架会闪烁
  const groundZ = useMemo(() => {
    let minZ = 0;
    for (const n of assembly.nodes) minZ = Math.min(minZ, n.position[2] - fittingDims(assembly, nodeSpec(n).ports).outerDiameter / 2);
    for (const s of assembly.segments) for (const e of [s.from, s.to]) if ("free" in e) minZ = Math.min(minZ, e.free[2] - radius);
    return Math.floor(minZ) - 1;
  }, [assembly, radius]);
  const selectedNode = selection?.type === "node" ? selection.id : selection?.type === "port" ? selection.node : null;
  return (
    <Canvas camera={{ position: [extent * 1.2, extent * 0.9, extent * 1.4], fov: 45, near: 2, far: 100000 }} gl={{ antialias: true, logarithmicDepthBuffer: true }} onPointerMissed={() => onSelect(null)}>
      <CameraRange extent={extent} />
      <color attach="background" args={[T.bg]} />
      <ambientLight intensity={theme === "light" ? 0.9 : 0.6} />
      <hemisphereLight args={[theme === "light" ? "#ffffff" : "#8899bb", theme === "light" ? "#c9d2de" : "#222831", 0.5]} />
      <directionalLight position={[extent, extent * 2, extent]} intensity={1.2} />
      <directionalLight position={[-extent, extent, -extent]} intensity={0.4} />
      {/* 我们的坐标 Z 向上；three 默认 Y 向上，整体绕 X 转 -90° */}
      <group rotation={[-Math.PI / 2, 0, 0]}>
        {assembly.nodes.map((n) => (
          <FittingMesh
            key={n.id}
            a={assembly}
            node={n}
            selected={selectedNode === n.id}
            showPorts={selectedNode === n.id || assembly.nodes.length <= 1}
            fittingColor={T.fitting}
            onSelect={() => onSelect({ type: "node", id: n.id })}
            onSelectPort={(port) => onSelect({ type: "port", node: n.id, port })}
          />
        ))}
        {(assembly.parts ?? []).filter((p) => p.placement).map((p) => <PartMesh key={p.id} a={assembly} part={p} />)}
        {resolved.segments.map((s) => {
          const a = "free" in s.from ? s.from.free : s.from.stopPoint;
          const b = "free" in s.to ? s.to.free : s.to.stopPoint;
          return (
            <PipeMesh
              key={s.segment.id}
              from={a}
              to={b}
              radius={radius}
              selected={selection?.type === "segment" && selection.id === s.segment.id}
              onSelect={() => onSelect({ type: "segment", id: s.segment.id })}
            />
          );
        })}
      </group>
      <Grid args={[extent * 6, extent * 6]} cellSize={100} sectionSize={500} cellThickness={0.8} sectionThickness={1.3} cellColor={T.cell} sectionColor={T.section} fadeDistance={Math.max(6000, extent * 8)} fadeStrength={1.2} infiniteGrid followCamera={false} position={[0, groundZ, 0]} />
      <OrbitControls makeDefault target={[extent * 0.3, extent * 0.3, 0]} minDistance={50} maxDistance={60000} />
      <GizmoHelper alignment={compact ? "top-right" : "bottom-center"} margin={compact ? [56, 110] : [80, 70]}>
        <AxesGizmo dark={theme === "dark"} />
      </GizmoHelper>
    </Canvas>
  );
}
