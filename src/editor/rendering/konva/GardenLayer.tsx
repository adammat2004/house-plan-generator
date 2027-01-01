"use client";

import type { Context } from "konva/lib/Context";
import { memo } from "react";
import { Group, Line, Rect, Shape } from "react-konva";
import { groundRect } from "@/domain/exterior/grounds";
import type { DetachedGarage, GardenThing } from "@/domain/plan/types";
import type { Garden, GardenTree } from "../scene/garden";
import { gardenMarks, plantedTrees } from "../scene/gardenDrawing";
import { finishPattern } from "./patterns";
import { Poly, ringsOf } from "./Poly";
import { SITE_THEME as S } from "./theme";

/** Where shadows fall, m per metre of height: to the south-east, down and right on screen. */
const SHADOW = { x: 0.25, y: -0.25 };

/** Every tree as one shape: their shadows first, then each canopy, lit from the north-west. */
function Trees({ trees }: { trees: GardenTree[] }) {
  return (
    <Shape
      listening={false}
      perfectDrawEnabled={false}
      sceneFunc={(ctx: Context, shape) => {
        const scale = Math.abs(shape.getAbsoluteScale().x) || 1;
        ctx.beginPath();
        for (const t of trees) {
          const [x, y] = [t.x + t.r * 0.35, t.y - t.r * 0.35];
          ctx.moveTo(x + t.r, y);
          ctx.arc(x, y, t.r, 0, Math.PI * 2);
        }
        ctx.setAttr("fillStyle", S.treeShadow);
        ctx.fill();
        // A ring of lobes round a full middle, as one path so they fill as one canopy; `grow` widens every lobe.
        const canopy = (t: GardenTree, grow: number) => {
          ctx.beginPath();
          const lobes = 7;
          for (let i = 0; i < lobes; i++) {
            const a = (i / lobes) * Math.PI * 2 + t.shade;
            const [x, y, r] = [t.x + Math.cos(a) * t.r * 0.45, t.y + Math.sin(a) * t.r * 0.45, t.r * (0.48 + ((i * 37) % 7) / 70) + grow];
            ctx.moveTo(x + r, y);
            ctx.arc(x, y, r, 0, Math.PI * 2);
          }
          ctx.moveTo(t.x + t.r * 0.6 + grow, t.y);
          ctx.arc(t.x, t.y, t.r * 0.6 + grow, 0, Math.PI * 2);
        };
        for (const t of trees) {
          // The edge is the canopy a pixel wider underneath, so only its outline shows, not every lobe's.
          canopy(t, 1.2 / scale);
          ctx.setAttr("fillStyle", S.canopyEdge);
          ctx.fill();
          canopy(t, 0);
          ctx.setAttr("fillStyle", S.canopy[t.shade % S.canopy.length]);
          ctx.fill();
          ctx.beginPath();
          ctx.arc(t.x - t.r * 0.22, t.y + t.r * 0.22, t.r * 0.42, 0, Math.PI * 2);
          ctx.setAttr("fillStyle", S.canopyLight);
          ctx.fill();
        }
      }}
    />
  );
}

/** A detached garage from above: its roof with the ridge or hips drawn on, and its name. */
function Outbuilding({ garage }: { garage: DetachedGarage }) {
  const r = groundRect(garage);
  const [w, h] = [r.maxX - r.minX, r.maxY - r.minY];
  const line = { stroke: S.outbuildingLine, strokeWidth: 1, strokeScaleEnabled: false, listening: false };
  const [cx, cy] = [garage.position.x, garage.position.y];
  // A gable's ridge runs back from the door; a hip's along the longer way, in from each end by half the shorter.
  const alongX = garage.roof === "gabled" ? garage.facing === "east" || garage.facing === "west" : w >= h;
  const inset = garage.roof === "hipped" ? Math.min(w, h) / 2 : 0;
  const [a, b] = alongX ? [{ x: r.minX + inset, y: cy }, { x: r.maxX - inset, y: cy }] : [{ x: cx, y: r.minY + inset }, { x: cx, y: r.maxY - inset }];
  const hips = garage.roof !== "hipped" ? [] : alongX ? [[r.minX, r.minY, a.x, a.y, r.minX, r.maxY], [r.maxX, r.minY, b.x, b.y, r.maxX, r.maxY]] : [[r.minX, r.minY, a.x, a.y, r.maxX, r.minY], [r.minX, r.maxY, b.x, b.y, r.maxX, r.maxY]];
  return (
    <Group name="outbuilding" listening={false}>
      <Rect x={r.minX + SHADOW.x} y={r.minY + SHADOW.y} width={w} height={h} fill={S.treeShadow} listening={false} />
      <Rect x={r.minX} y={r.minY} width={w} height={h} fill={S.outbuilding} {...line} />
      {garage.roof !== "flat" && <Line points={[a.x, a.y, b.x, b.y]} {...line} />}
      {hips.map((points, i) => (
        <Line key={i} points={points} {...line} />
      ))}
    </Group>
  );
}

/** Pools, pergolas, beds, walls and the rest, from above. */
function Things({ things }: { things: GardenThing[] }) {
  return (
    <Group name="garden-things" listening={false}>
      {gardenMarks(things).map(({ id, marks }) => (
        <Group key={id} listening={false}>
          {marks.map((m, i) => (
            <Poly key={i} rings={[m.points]} fill={m.fill && S.thing[m.fill]} stroke={m.line && S.thing[m.line]} strokeWidth={1.2} />
          ))}
        </Group>
      ))}
    </Group>
  );
}

/** How far in from the edge of a made-up garden it fades into the paper, m. */
const FADE = 3;

/**
 * The edge of a made-up garden, fading into the paper rather than stopping
 * at a hard line: a band along each side of the plot, paper at the edge and
 * clear by FADE inside it. A site's own plot keeps its hedges crisp.
 */
function GardenFade({ lay, paper }: { lay: Garden["lay"]; paper: string }) {
  const { plot, about, turn } = lay;
  return (
    <Shape
      name="garden-fade"
      listening={false}
      perfectDrawEnabled={false}
      sceneFunc={(ctx: Context) => {
        const clear = paper.length === 7 ? `${paper}00` : "rgba(0,0,0,0)";
        const band = (x0: number, y0: number, x1: number, y1: number, rect: [number, number, number, number]) => {
          const g = ctx.createLinearGradient(x0, y0, x1, y1);
          g.addColorStop(0, paper);
          g.addColorStop(1, clear);
          ctx.setAttr("fillStyle", g);
          ctx.fillRect(...rect);
        };
        // The plot may lie turned round the house.
        if (turn) {
          ctx.translate(about.x, about.y);
          ctx.rotate((turn * Math.PI) / 180);
          ctx.translate(-about.x, -about.y);
        }
        // A little past the plot too, so no sliver of the lawn's anti-aliased edge shows.
        const o = 0.1;
        const [minX, minY, maxX, maxY] = [plot.minX - o, plot.minY - o, plot.maxX + o, plot.maxY + o];
        const [w, h, f] = [maxX - minX, maxY - minY, FADE + o];
        band(minX, 0, minX + f, 0, [minX, minY, f, h]);
        band(maxX, 0, maxX - f, 0, [maxX - f, minY, f, h]);
        band(0, minY, 0, minY + f, [minX, minY, w, f]);
        band(0, maxY, 0, maxY - f, [minX, maxY - f, w, f]);
      }}
    />
  );
}

/**
 * The garden round the house in world metres, under the plan: lawn,
 * gravel, terrace, path, hedges and trees, and the plan's own patios,
 * driveways, garages, pools and the rest: a handful of shapes in all.
 * Plain plan images leave it out; presentation images keep it.
 */
export const GardenLayer = memo(function GardenLayer({ garden, density, paper }: { garden: Garden; density: number; paper: string }) {
  // The garden is seen from further off than the floors; half their density is plenty.
  const d = Math.max(32, density / 2);
  return (
    <Group name="garden" listening={false}>
      {/* Where a made-up garden has no hedge, the lawn runs on to the plot's edge. */}
      <Poly rings={ringsOf(garden.fromSite ? garden.lawn : garden.lawnToEdge)} fill={S.lawn} pattern={finishPattern("lawn", d)} />
      {/* Hedges mark a real boundary: the site's plot. A garden made up round the house fades out instead. */}
      {garden.fromSite && (
        <>
          <Group x={SHADOW.x} y={SHADOW.y} listening={false}>
            <Poly rings={ringsOf(garden.hedges)} fill={S.hedgeShadow} />
          </Group>
          <Poly rings={ringsOf(garden.hedges)} fill={S.hedge} stroke={S.hedgeEdge} strokeWidth={1} />
        </>
      )}
      <Poly rings={ringsOf(garden.apron)} fill={S.gravel} pattern={finishPattern("gravel", density)} />
      <Poly rings={ringsOf(garden.terrace)} fill={S.paving} pattern={finishPattern("paving", d)} stroke={S.pavingJoint} strokeWidth={1} />
      <Poly rings={ringsOf(garden.path)} fill={S.paving} pattern={finishPattern("paving", d)} stroke={S.pavingJoint} strokeWidth={1} />
      {garden.paving.map((p) => (
        <Poly key={p.id} rings={ringsOf(p.shape)} fill={S.surface[p.surface]} pattern={p.surface === "paving" ? finishPattern("paving", d) : p.surface === "gravel" ? finishPattern("gravel", density) : null} stroke={S.pavingJoint} strokeWidth={1} />
      ))}
      <Things things={garden.things ?? []} />
      <Trees trees={[...garden.trees, ...plantedTrees(garden.things ?? [])]} />
      {garden.garages.map((g) => (
        <Outbuilding key={g.id} garage={g} />
      ))}
      {!garden.fromSite && <GardenFade lay={garden.lay} paper={paper} />}
    </Group>
  );
});
