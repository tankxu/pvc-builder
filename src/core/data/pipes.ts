/**
 * 管材库原始数据。每一条都标注来源，数字从标准原文 / 标准表格核对，不要凭记忆改。
 * 单位：mm（ASTM 原值为英寸，保留 inch 字段并换算）。
 */
import type { PipeSpec } from "../pipes.js";

const TIS_SOURCE =
  "TIS 17-2561 (มอก.17-2561) ตารางที่ 2, https://www.tisi.go.th/data/standard/fulltext/TIS-17-2561m.pdf p.3";

type TisRow = [
  nominal: number,
  inch: string,
  od: number,
  odTol: number,
  walls: Partial<Record<"5" | "7" | "8.5" | "10.5" | "13.5", [e: number, tol: number]>>,
];

// 泰标 TIS 17-2561 表 2（普通平端管）。"-" 表示该等级不生产。
const TIS_ROWS: TisRow[] = [
  [18, "1/2", 22, 0.15, { "7": [1.5, 0.15], "8.5": [2.0, 0.15], "10.5": [2.3, 0.15], "13.5": [2.6, 0.15] }],
  [20, "3/4", 26, 0.15, { "7": [1.5, 0.15], "8.5": [2.0, 0.15], "10.5": [2.3, 0.15], "13.5": [2.6, 0.15] }],
  [25, "1", 34, 0.15, { "7": [1.5, 0.15], "8.5": [2.0, 0.15], "10.5": [2.4, 0.2], "13.5": [3.0, 0.25] }],
  [35, "1-1/4", 42, 0.15, { "5": [1.5, 0.15], "7": [1.8, 0.15], "8.5": [2.2, 0.2], "10.5": [2.6, 0.2], "13.5": [3.1, 0.25] }],
  [40, "1-1/2", 48, 0.15, { "5": [1.5, 0.15], "7": [1.9, 0.15], "8.5": [2.3, 0.2], "10.5": [2.8, 0.2], "13.5": [3.5, 0.25] }],
  [55, "2", 60, 0.15, { "5": [1.8, 0.2], "7": [2.4, 0.2], "8.5": [2.9, 0.25], "10.5": [3.5, 0.25], "13.5": [4.3, 0.3] }],
  [65, "2-1/2", 76, 0.2, { "5": [2.2, 0.2], "7": [2.9, 0.2], "8.5": [3.5, 0.25], "10.5": [4.4, 0.3], "13.5": [5.4, 0.3] }],
  [80, "3", 89, 0.2, { "5": [2.6, 0.2], "7": [3.5, 0.25], "8.5": [4.1, 0.3], "10.5": [5.2, 0.35], "13.5": [6.4, 0.4] }],
  [100, "4", 114, 0.3, { "5": [3.2, 0.2], "7": [4.3, 0.25], "8.5": [5.2, 0.3], "10.5": [6.5, 0.35], "13.5": [8.1, 0.5] }],
];

const ASTM_D1785_SOURCE =
  "ASTM D1785 (Sch 40/80), table via engineeringtoolbox.com/pvc-cpvc-pipes-dimensions-d_795.html, cross-checked with Wavin/Charlotte Pipe data sheets";
const ASTM_D2241_SOURCE =
  "ASTM D2241 (SDR-PR), table via engineeringtoolbox.com/ASTM-D2241-pvc-sdr-pipe-d_2129.html, each cell re-checked against OD/SDR";

type AstmRow = [
  inch: string,
  odIn: number,
  sch40In: number,
  sch80In: number,
  sdr13_5In: number | null,
  sdr21In: number | null,
  sdr26In: number | null,
];

// 美标 IPS 外径系列。壁厚为最小壁厚（英寸）。
const ASTM_ROWS: AstmRow[] = [
  ["1/2", 0.84, 0.109, 0.147, 0.062, null, null],
  ["3/4", 1.05, 0.113, 0.154, 0.078, 0.06, null],
  ["1", 1.315, 0.133, 0.179, 0.097, 0.063, 0.06],
  ["1-1/4", 1.66, 0.14, 0.191, 0.123, 0.079, 0.064],
  ["1-1/2", 1.9, 0.145, 0.2, 0.141, 0.09, 0.073],
  ["2", 2.375, 0.154, 0.218, 0.176, 0.113, 0.091],
  ["2-1/2", 2.875, 0.203, 0.276, 0.213, 0.137, 0.11],
  ["3", 3.5, 0.216, 0.3, 0.259, 0.167, 0.135],
  ["4", 4.5, 0.237, 0.337, 0.333, 0.214, 0.173],
];

const IN = 25.4;
const r2 = (x: number) => Math.round(x * 100) / 100;

function buildTis(): PipeSpec[] {
  const out: PipeSpec[] = [];
  for (const [nominal, inch, od, odTol, walls] of TIS_ROWS) {
    for (const [cls, [wall, wallTol]] of Object.entries(walls) as [string, [number, number]][]) {
      out.push({
        id: `tis17-${nominal}-pvc${cls}`,
        standard: "TIS 17-2561",
        series: `PVC ${cls}`,
        nominal: String(nominal),
        inch,
        label: `泰标 ${inch}" (${nominal}) PVC ${cls}`,
        od,
        odTol,
        wall,
        wallTol,
        source: TIS_SOURCE,
      });
    }
  }
  return out;
}

function buildAstm(): PipeSpec[] {
  const out: PipeSpec[] = [];
  for (const [inch, odIn, s40, s80, sdr135, sdr21, sdr26] of ASTM_ROWS) {
    const od = r2(odIn * IN);
    const mk = (series: string, standard: string, wallIn: number, source: string, idSeries: string): PipeSpec => ({
      id: `${idSeries}-${inch}`,
      standard,
      series,
      nominal: inch,
      inch,
      label: `美标 ${inch}" ${series}`,
      od,
      // D1785/D2241 的外径公差按尺寸不同（1/2"–1-1/2" 为 ±0.004"），这里统一取 ±0.1 mm 作保守值
      odTol: 0.1,
      wall: r2(wallIn * IN),
      wallTol: null,
      wallIsMinimum: true,
      source,
    });
    out.push(mk("Sch 40", "ASTM D1785", s40, ASTM_D1785_SOURCE, "astm-sch40"));
    out.push(mk("Sch 80", "ASTM D1785", s80, ASTM_D1785_SOURCE, "astm-sch80"));
    if (sdr135 != null) out.push(mk("SDR 13.5", "ASTM D2241", sdr135, ASTM_D2241_SOURCE, "astm-sdr13.5"));
    if (sdr21 != null) out.push(mk("SDR 21", "ASTM D2241", sdr21, ASTM_D2241_SOURCE, "astm-sdr21"));
    if (sdr26 != null) out.push(mk("SDR 26", "ASTM D2241", sdr26, ASTM_D2241_SOURCE, "astm-sdr26"));
  }
  return out;
}

export const BUILTIN_PIPES: PipeSpec[] = [...buildTis(), ...buildAstm()];

/** Tank 实际购买的管：ท่อน้ำไทย 1/2" ชั้น 13.5 */
export const DEFAULT_PIPE_ID = "tis17-18-pvc13.5";
