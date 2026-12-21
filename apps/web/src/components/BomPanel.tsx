import { useState } from "react";
import type { Assembly, Bom } from "@pvc/core";
import { formatBom } from "@pvc/core";
import { downloadBytes, fittingStl } from "../geometry.ts";

export function BomPanel({ assembly, bom }: { assembly: Assembly; bom: Bom }) {
  const [busy, setBusy] = useState<string | null>(null);
  const dl = async (type: Bom["fittings"][number]["type"], file: string) => {
    setBusy(type);
    try {
      downloadBytes(file, await fittingStl(assembly, type), "model/stl");
    } finally {
      setBusy(null);
    }
  };
  const dlAll = async () => {
    for (const f of bom.fittings) await dl(f.type, f.file);
  };
  return (
    <div className="panel-body">
      <h3>切割清单</h3>
      {bom.cuts.length === 0 ? (
        <p className="muted">还没有管段。</p>
      ) : (
        <table>
          <thead><tr><th>长度 mm</th><th>数量</th><th>管段</th></tr></thead>
          <tbody>
            {bom.cuts.map((c) => (
              <tr key={c.length}><td className="num">{c.length}</td><td className="num">{c.qty}</td><td className="muted small">{c.segments.join(", ")}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {bom.cuts.length > 0 && (
        <p className="small">
          合计 {bom.cuts.reduce((s, c) => s + c.qty, 0)} 段 / {bom.totalCutLength} mm，按 {bom.sticks.stickLength} mm 整管需 <b>{bom.sticks.count}</b> 根（余料 {bom.sticks.wasteMm} mm）
        </p>
      )}
      {bom.sticks.sticks.map((s, i) => (
        <p key={i} className="small muted">第 {i + 1} 根：{s.join(" + ")}</p>
      ))}

      <h3>接头（3D 打印）</h3>
      {bom.fittings.length === 0 ? (
        <p className="muted">还没有接头。</p>
      ) : (
        <table>
          <thead><tr><th>接头</th><th>数量</th><th>承口 Ø / 深</th><th>STL</th></tr></thead>
          <tbody>
            {bom.fittings.map((f) => (
              <tr key={f.type}>
                <td>{f.label}<div className="muted small">{f.type}</div></td>
                <td className="num">{f.qty}</td>
                <td className="num small">{f.dims.boreDiameter} / {f.dims.socketDepth}</td>
                <td><button className="small" disabled={busy !== null} onClick={() => void dl(f.type, f.file)}>{busy === f.type ? "生成中…" : "下载"}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {bom.fittings.length > 1 && <button disabled={busy !== null} onClick={() => void dlAll()}>下载全部接头 STL</button>}
      {bom.warnings.length > 0 && (
        <div className="warn">
          {bom.warnings.map((w, i) => <p key={i}>⚠ {w}</p>)}
        </div>
      )}
      {bom.errors.length > 0 && (
        <div className="error">
          {bom.errors.map((w, i) => <p key={i}>✕ {w}</p>)}
        </div>
      )}
      <div className="row">
        <button className="ghost small" onClick={() => downloadBytes(`${assembly.name || "bom"}.md`, formatBom(bom), "text/markdown")}>下载 BOM (Markdown)</button>
        <button className="ghost small" onClick={() => downloadBytes(`${assembly.name || "assembly"}.pvc.json`, JSON.stringify(assembly, null, 2), "application/json")}>下载方案 JSON</button>
      </div>
    </div>
  );
}
