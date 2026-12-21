#!/usr/bin/env node
import { parseArgs } from "node:util";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PipeLibrary } from "../core/pipes.js";
import { FITTING_TYPES, type FittingTypeId, type FittingStyle } from "../core/fittings.js";
import { parseAssembly, resolveAssembly } from "../core/assembly.js";
import { buildBom, formatBom } from "../core/bom.js";
import { generateFitting } from "../cad/fitting-geometry.js";
import { manifoldToStl } from "../cad/stl.js";
import { RulePlanner } from "../ai/planner.js";

const pipes = new PipeLibrary();

function usage(): never {
  console.log(`用法:
  pvc pipes [--standard "TIS 17-2561"] [--inch 1/2]        列出管材库
  pvc fitting <type> [--pipe ID] [--style round|angular|ribbed] [--clearance 0.3]
              [--screw] [--no-passage] -o out.stl            导出接头 STL
  pvc bom <file.pvc.json> [--stl <dir>] [--stick 4000]      出物料清单（可同时导出所用接头 STL）
  pvc plan box --w 600 --d 400 --h 800 [--pipe ID] [--style round] -o frame.pvc.json
                                                            规则生成立方框架

接头类型: ${Object.keys(FITTING_TYPES).join(", ")}
默认管材: ${pipes.defaultId}`);
  process.exit(1);
}

async function cmdPipes(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { standard: { type: "string" }, inch: { type: "string" } } });
  const rows = pipes.list({ standard: values.standard, inch: values.inch });
  console.log("| id | 标准 | 规格 | 外径 mm | 壁厚 mm | 内径 mm |");
  console.log("|---|---|---|---:|---:|---:|");
  for (const p of rows)
    console.log(`| ${p.id}${p.id === pipes.defaultId ? " *" : ""} | ${p.standard} | ${p.label} | ${p.od} ±${p.odTol} | ${p.wall}${p.wallIsMinimum ? " (min)" : ""} | ${(p.od - 2 * p.wall).toFixed(2)} |`);
  console.log(`\n共 ${rows.length} 条，* 为默认`);
}

async function cmdFitting(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      pipe: { type: "string", default: pipes.defaultId },
      style: { type: "string", default: "round" },
      clearance: { type: "string" },
      wall: { type: "string" },
      depth: { type: "string" },
      screw: { type: "boolean", default: false },
      "no-passage": { type: "boolean", default: false },
      o: { type: "string" },
    },
  });
  const type = positionals[0] as FittingTypeId | undefined;
  if (!type || !(type in FITTING_TYPES)) usage();
  const pipe = pipes.get(values.pipe!);
  const t0 = performance.now();
  const g = await generateFitting(pipe, type, {
    style: values.style as FittingStyle,
    clearance: values.clearance ? Number(values.clearance) : undefined,
    wall: values.wall ? Number(values.wall) : undefined,
    socketDepth: values.depth ? Number(values.depth) : undefined,
    screwHole: values.screw,
    passage: !values["no-passage"],
  });
  const stl = manifoldToStl(g.manifold, `${type} ${pipe.id}`);
  const out = values.o ?? `${type}_${pipe.id}_${g.options.style}.stl`.replace(/\//g, "-");
  await writeFile(out, stl);
  const bb = g.manifold.boundingBox();
  console.log(`${FITTING_TYPES[type].label} ${type} / ${pipe.label} / ${g.options.style}`);
  console.log(`  承口孔径 Ø${g.dims.boreDiameter}（管外径 ${pipe.od} +${pipe.odTol} + 间隙 ${g.options.clearance}）`);
  console.log(`  承口深度 ${g.dims.socketDepth}，外径 Ø${g.dims.outerDiameter}，中心到管端 ${g.dims.stop}`);
  console.log(`  体积 ${(g.manifold.volume() / 1000).toFixed(1)} cm³，包围盒 ${bb.min.map((v: number) => v.toFixed(1))} ~ ${bb.max.map((v: number) => v.toFixed(1))}`);
  console.log(`  三角形 ${stl.length > 84 ? (stl.length - 84) / 50 : 0}，${(performance.now() - t0).toFixed(0)} ms → ${out}`);
  g.manifold.delete();
}

async function cmdBom(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { stl: { type: "string" }, stick: { type: "string" }, json: { type: "boolean", default: false } },
  });
  const file = positionals[0];
  if (!file) usage();
  const asm = parseAssembly(JSON.parse(await readFile(file, "utf8")));
  const resolved = resolveAssembly(asm, pipes);
  const bom = buildBom(resolved, pipes, { stickLength: values.stick ? Number(values.stick) : undefined });
  console.log(values.json ? JSON.stringify(bom, null, 2) : formatBom(bom));
  if (values.stl) {
    await mkdir(values.stl, { recursive: true });
    for (const f of bom.fittings) {
      const g = await generateFitting(bom.pipe, f.ports, asm.fitting);
      await writeFile(join(values.stl, f.file), manifoldToStl(g.manifold, f.file));
      g.manifold.delete();
      console.log(`已导出 ${join(values.stl, f.file)}`);
    }
  }
  if (bom.errors.length) process.exit(2);
}

async function cmdPlan(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      w: { type: "string" }, d: { type: "string" }, h: { type: "string" },
      pipe: { type: "string", default: pipes.defaultId },
      style: { type: "string", default: "round" },
      name: { type: "string" },
      o: { type: "string" },
    },
  });
  if (positionals[0] !== "box" || !values.w || !values.d || !values.h) usage();
  const asm = await new RulePlanner().plan({
    kind: "structure",
    template: "box-frame",
    params: { width: Number(values.w), depth: Number(values.d), height: Number(values.h) },
    pipe: values.pipe,
    fitting: { style: values.style as FittingStyle },
    name: values.name,
  });
  const json = JSON.stringify(asm, null, 2);
  if (values.o) {
    await writeFile(values.o, json);
    console.log(`已写入 ${values.o}（${asm.nodes.length} 个节点，${asm.segments.length} 根管）`);
  } else console.log(json);
}

const [cmd, ...rest] = process.argv.slice(2);
const commands: Record<string, (a: string[]) => Promise<void>> = { pipes: cmdPipes, fitting: cmdFitting, bom: cmdBom, plan: cmdPlan };
if (!cmd || !(cmd in commands)) usage();
commands[cmd](rest).catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
