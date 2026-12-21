import { z } from "zod";
import { BUILTIN_PIPES, DEFAULT_PIPE_ID } from "./data/pipes.js";

export const PipeSpecSchema = z.object({
  id: z.string(),
  standard: z.string(),
  series: z.string(),
  nominal: z.string(),
  inch: z.string().nullable().optional(),
  label: z.string(),
  od: z.number().positive(),
  odTol: z.number().nonnegative(),
  wall: z.number().positive(),
  wallTol: z.number().nonnegative().nullable(),
  wallIsMinimum: z.boolean().optional(),
  source: z.string(),
});
export type PipeSpec = z.infer<typeof PipeSpecSchema>;

export class PipeLibrary {
  private readonly byId = new Map<string, PipeSpec>();

  constructor(specs: PipeSpec[] = BUILTIN_PIPES) {
    for (const s of specs) this.add(s);
  }

  add(spec: PipeSpec): void {
    const parsed = PipeSpecSchema.parse(spec);
    if (this.byId.has(parsed.id)) throw new Error(`duplicate pipe id: ${parsed.id}`);
    this.byId.set(parsed.id, parsed);
  }

  get(id: string): PipeSpec {
    const s = this.byId.get(id);
    if (!s) throw new Error(`unknown pipe id: ${id}`);
    return s;
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  list(filter?: { standard?: string; inch?: string }): PipeSpec[] {
    return [...this.byId.values()].filter(
      (s) => (!filter?.standard || s.standard === filter.standard) && (!filter?.inch || s.inch === filter.inch),
    );
  }

  get defaultId(): string {
    return DEFAULT_PIPE_ID;
  }
}

/** 管内径（名义） */
export const innerDiameter = (p: PipeSpec): number => p.od - 2 * p.wall;
/** 实际可能出现的最大外径（用于承口） */
export const maxOuterDiameter = (p: PipeSpec): number => p.od + p.odTol;

export { BUILTIN_PIPES, DEFAULT_PIPE_ID };
