import { useEffect, useState } from "react";
import type { Assembly, Bom } from "@pvc/core";
import { formatBom } from "@pvc/core";
import { downloadBytes, fittingGeometry, fittingStl, geometryThumbnail, partBuild, type PartBuild } from "../geometry.ts";
import { IDownload } from "./icons.tsx";
import { toast } from "./ui.tsx";

export function BomPanel({ assembly, bom }: { assembly: Assembly; bom: Bom }) {
  const [busy, setBusy] = useState<string | null>(null);
  const dl = async (f: Bom["fittings"][number]) => {
    setBusy(f.key);
    try { downloadBytes(f.file, await fittingStl(assembly, f.key, f.ports), "model/stl"); }
    catch (e) { toast((e as Error).message, "error"); }
    finally { setBusy(null); }
  };
  const total = bom.cuts.reduce((s, c) => s + c.qty, 0);
  return (
    <div className="bom">
      <div className="stats">
        <div className="stat"><b>{total}</b><span>段管</span></div>
        <div className="stat"><b>{(bom.totalCutLength / 1000).toFixed(2)}</b><span>米</span></div>
        <div className="stat"><b>{bom.sticks.count}</b><span>根 {bom.sticks.stickLength / 1000} m 整管</span></div>
        <div className="stat"><b>{bom.fittings.reduce((s, f) => s + f.qty, 0)}</b><span>个接头</span></div>
      </div>

      <div className="sec-title">切割清单</div>
      {bom.cuts.length === 0 ? <p className="hint">还没有管段。</p> : (
        <table className="tbl">
          <thead><tr><th>长度</th><th className="num">数量</th><th>管段</th></tr></thead>
          <tbody>
            {bom.cuts.map((c) => (
              <tr key={c.length}><td className="num strong">{c.length} <small>mm</small></td><td className="num">× {c.qty}</td><td className="dim">{c.segments.join(", ")}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {bom.sticks.sticks.length > 0 && (
        <details className="details">
          <summary>下料方案（余料 {bom.sticks.wasteMm} mm）</summary>
          {bom.sticks.sticks.map((s, i) => <div key={i} className="dim">第 {i + 1} 根：{s.join(" + ")}</div>)}
        </details>
      )}

      <div className="sec-title">接头 · 3D 打印</div>
      {bom.fittings.length === 0 ? <p className="hint">还没有接头。</p> : (
        <ul className="fit-list">
          {bom.fittings.map((f) => (
            <li key={f.key}>
              <FitThumb assembly={assembly} specKey={f.key} ports={f.ports} />
              <div className="fit-main">
                <div className="fit-title">{f.label} <span className="dim">× {f.qty}</span></div>
                <div className="dim">承口 Ø{f.dims.boreDiameter} · 深 {f.dims.socketDepth} · 外 Ø{f.dims.outerDiameter}{f.type === "custom" ? ` · 节点 ${f.nodes.join(", ")}` : ""}</div>
              </div>
              <button type="button" className="btn sm" disabled={busy !== null} onClick={() => void dl(f)}>
                {busy === f.key ? <span className="spinner" /> : <IDownload />} STL
              </button>
            </li>
          ))}
        </ul>
      )}
      {bom.fittings.length > 1 && (
        <button type="button" className="btn block mt" disabled={busy !== null} onClick={async () => { for (const f of bom.fittings) await dl(f); }}>
          <IDownload /> 下载全部接头 STL
        </button>
      )}

      {(assembly.parts ?? []).length > 0 && (
        <>
          <div className="sec-title">打印零件 · 自定义</div>
          <ul className="fit-list">
            {assembly.parts.map((p) => <PartRow key={p.id} assembly={assembly} part={p} />)}
          </ul>
        </>
      )}
      {bom.warnings.length > 0 && <div className="callout warn">{bom.warnings.map((w, i) => <p key={i}>{w}</p>)}</div>}
      {bom.errors.length > 0 && <div className="callout error">{bom.errors.map((w, i) => <p key={i}>{w}</p>)}</div>}

      <div className="btn-row">
        <button type="button" className="btn ghost sm" onClick={() => downloadBytes(`${assembly.name || "bom"}.md`, formatBom(bom), "text/markdown")}>导出 BOM (Markdown)</button>
      </div>
    </div>
  );
}

function PartRow({ assembly, part }: { assembly: Assembly; part: Assembly["parts"][number] }) {
  const [b, setB] = useState<PartBuild | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setB(null); setErr(null);
    partBuild(assembly, part).then((x) => alive && setB(x)).catch((e) => alive && setErr((e as Error).message));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(part), assembly.pipe, assembly.fitting.clearance]);
  return (
    <li>
      <div className="thumb-img">{b ? <img src={geometryThumbnail(`part|${part.id}|${JSON.stringify(part.shapes)}`, b.geometry, "#f0b35a")} alt="" /> : <span className="spinner" />}</div>
      <div className="fit-main">
        <div className="fit-title">{part.name} <span className="dim">× {part.qty}</span></div>
        {part.description && <div className="dim">{part.description}</div>}
        {b && <div className="dim">{b.size.map((v) => v.toFixed(0)).join(" × ")} mm · {b.volumeCm3.toFixed(1)} cm³{part.printNotes ? ` · ${part.printNotes}` : ""}</div>}
        {b?.problems.length ? <div className="warn small">{b.problems.join("；")}</div> : null}
        {err && <div className="error small">生成失败：{err}</div>}
      </div>
      <button type="button" className="btn sm" disabled={!b} onClick={() => b && downloadBytes(`part_${part.id}.stl`, b.stl, "model/stl")}>
        {b ? <IDownload /> : <span className="spinner" />} STL
      </button>
    </li>
  );
}

function FitThumb({ assembly, specKey, ports }: { assembly: Assembly; specKey: string; ports: readonly [number, number, number][] }) {
  const [url, setUrl] = useState<string | null>(null);
  const k = `${specKey}|${assembly.pipe}|${JSON.stringify(assembly.fitting)}`;
  useEffect(() => {
    let alive = true;
    setUrl(null);
    fittingGeometry(assembly, specKey, ports).then((g) => alive && setUrl(geometryThumbnail(k, g, "#e7e3dc"))).catch(() => undefined);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k]);
  return <div className="thumb-img">{url ? <img src={url} alt="" /> : <span className="spinner" />}</div>;
}
