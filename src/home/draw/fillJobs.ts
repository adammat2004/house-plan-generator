import type { HouseBrief } from "@/domain/brief/schema";
import type { PlanDocument } from "@/domain/plan/types";
import { layoutsInside, projectFromOutline, shellOf, type DrawnHouse } from "@/domain/project/fromOutline";
import type { ProjectDocument } from "@/domain/project/schema";

/** The planning the drawing page asks for: rooms to show in the outline as they're picked, and the finished project. */
export type FillJob =
  | { kind: "preview"; house: DrawnHouse; brief: HouseBrief }
  | { kind: "build"; house: DrawnHouse; brief: HouseBrief; ids: { id: string; idPrefix: string; now: string }; name: string };

export type FillAnswer = { ok: false; message: string } | { ok: true; plan: PlanDocument; notes: string[] } | { ok: true; project: ProjectDocument };

export function runFillJob(job: FillJob): FillAnswer {
  try {
    if (job.kind === "build") return projectFromOutline(job.house, job.brief, { ...job.ids, name: job.name });
    const shell = shellOf(job.house, { id: "drawn", idPrefix: "drawn" });
    if (!shell.ok) return shell;
    const result = layoutsInside(shell.plan, job.brief, { count: 1, idPrefix: "preview" });
    const [first] = result.candidates;
    return first ? { ok: true, plan: first.document, notes: first.notes } : { ok: false, message: result.issues[0]?.message ?? "These rooms don't fit in this outline." };
  } catch (error) {
    console.error("Couldn't lay out the rooms:", error);
    return { ok: false, message: "Something went wrong laying out these rooms. Try changing the shape or the rooms a little." };
  }
}
