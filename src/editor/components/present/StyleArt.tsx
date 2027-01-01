import { EXTERIOR_PRESETS, takesWallColour, type ExteriorPresetId } from "@/domain/project/exterior";
import type { Appearance, WallColour } from "@/domain/project/schema";
import { DOOR_COLOUR, EXTERIOR, FRAMES, OAK_FRAME, ROOF, WALL_COLOUR } from "@/editor/rendering/three/exteriorPalette";

type Finish = Appearance["exterior"];
const colourOf = (finish: Finish, colour?: WallColour) => (colour && takesWallColour(finish) ? WALL_COLOUR[colour] : EXTERIOR[finish]);
const STONE = "#efe9dc";
const LIT = "#ffd694";

/** Lines across or up a wall for what it's made of. */
function Facing({ finish, x, y, w, h }: { finish: Finish; x: number; y: number; w: number; h: number }) {
  const across = (gap: number, stroke: string, width = 0.6) => Array.from({ length: Math.floor(h / gap) }, (_, i) => <line key={`a${i}`} x1={x} x2={x + w} y1={y + (i + 1) * gap} y2={y + (i + 1) * gap} stroke={stroke} strokeWidth={width} />);
  const up = (gap: number, stroke: string, width = 0.8) => Array.from({ length: Math.floor(w / gap) }, (_, i) => <line key={`u${i}`} x1={x + (i + 0.5) * gap} x2={x + (i + 0.5) * gap} y1={y} y2={y + h} stroke={stroke} strokeWidth={width} />);
  if (finish === "brick") return <g opacity="0.5">{across(4, "#7f4634")}</g>;
  if (finish === "stone" || finish === "limestone") return <g opacity="0.45">{across(6, "#8c867b")}</g>;
  if (finish === "timber") return <g opacity="0.6">{up(8, "#5e4630")}</g>;
  if (finish === "logs") return <g opacity="0.75">{across(4.5, "#5f421f", 1)}</g>;
  if (finish === "weatherboard") return <g opacity="0.25">{across(3.5, "#4a4a48")}</g>;
  if (finish === "half_timbered" || finish === "plaster_posts")
    return (
      <g>
        {up(finish === "half_timbered" ? 9 : 16, OAK_FRAME, finish === "half_timbered" ? 2 : 1.4)}
        <rect x={x} y={y} width={w} height={h} fill="none" stroke={OAK_FRAME} strokeWidth="2" />
      </g>
    );
  return null;
}

/** A front view of the house a style makes, two storeys at dusk, in the 3D scene's own colours and with what the style builds. */
export function StyleArt({ id, className }: { id: ExteriorPresetId; className: string }) {
  const { look, parts = {} } = EXTERIOR_PRESETS[id];
  const wall = colourOf(look.exterior, look.wallColour);
  const [roof, frame, door] = [ROOF[look.roof], FRAMES[look.frames], DOOR_COLOUR[look.doorColour]];
  const [x, w, eaves, floor, ground] = [46, 108, 48, 73, 98];
  const right = x + w;
  const out = look.eaves === "deep" ? 15 : 6;
  const slope = Math.tan((look.roofPitch * Math.PI) / 180);
  const rise = look.roofForm === "flat" ? 0 : Math.min(38, slope * (w / 2 + out) * 0.62);
  const top = eaves - rise;
  const gable = look.roofForm === "gabled";
  // A gable facing the street shows as the wall's own triangle under the roof's edge.
  const facing = gable && look.gableFacing === "front";
  const arched = parts.windows?.shape === "arched";
  const pane = (px: number, py: number, pw = 14, ph = 15) => (
    <g key={`${px},${py}`}>
      {parts.windows?.shutters && [px - 5.5, px + pw + 1.5].map((s) => <rect key={s} x={s} y={py} width="4" height={ph} fill={door} />)}
      {arched ? <path d={`M${px} ${py + ph}V${py + pw / 2}a${pw / 2} ${pw / 2} 0 0 1 ${pw} 0V${py + ph}Z`} fill={LIT} stroke={frame} strokeWidth="1.8" /> : <rect x={px} y={py} width={pw} height={ph} fill={LIT} stroke={frame} strokeWidth="1.8" />}
      {parts.windows?.style === "grid" && <path d={`M${px + pw / 3} ${py + 2}V${py + ph}M${px + (pw * 2) / 3} ${py + 2}V${py + ph}M${px} ${py + ph / 2}H${px + pw}`} stroke={frame} strokeWidth="0.9" />}
      {parts.windows?.style === "sash" && <path d={`M${px} ${py + ph / 2}H${px + pw}M${px + pw / 2} ${py}V${py + ph}`} stroke={frame} strokeWidth="0.9" />}
    </g>
  );
  const span = (width: number | "wide" | "front") => (width === "front" ? w : width === "wide" ? w * 0.75 : Math.min(w, width * 7.5));
  const porch = parts.porch;
  const half = porch ? span(porch.width) / 2 : 0;
  const posts = (n: number, from: number, thick: number, fill: string) => Array.from({ length: n }, (_, i) => <rect key={i} x={100 - half + 2 + (i * (half * 2 - 4 - thick)) / (n - 1)} y={from} width={thick} height={ground - from} fill={fill} />);
  const upper = [x + 10, x + 32, 93, right - 46, right - 24];
  return (
    <svg viewBox="0 0 200 116" className={className} aria-hidden>
      <rect width="200" height="116" fill="#7a4a78" />
      <circle cx="18" cy="82" r="18" fill="#3f5257" />
      <circle cx="186" cy="78" r="20" fill="#2c3a43" />
      <rect y={ground} width="200" height="18" fill="#3f4a50" />
      <polygon points="92,98 108,98 116,116 84,116" fill="#6a6072" />
      {parts.chimneys?.sides.map((s) => <rect key={s} x={s === "left" ? x + 8 : right - 17} y={Math.min(top + rise * 0.1, eaves - 20)} width="9" height={40} fill={colourOf(parts.chimneys!.finish)} />)}

      <rect x={x} y={eaves} width={w} height={ground - eaves} fill={wall} />
      <Facing finish={look.exterior} x={x} y={eaves} w={w} h={ground - eaves} />
      {parts.ground && (
        <>
          <rect x={x} y={floor} width={w} height={ground - floor} fill={colourOf(parts.ground.finish, parts.ground.colour)} />
          <Facing finish={parts.ground.finish} x={x} y={floor} w={w} h={ground - floor} />
        </>
      )}

      {facing && <polygon points={`${x},${eaves} 100,${top + 2} ${right},${eaves}`} fill={wall} />}
      {facing && <path d={`M${x - out} ${eaves + (out * rise) / (w / 2)}L100 ${top}L${right + out} ${eaves + (out * rise) / (w / 2)}`} fill="none" stroke={roof} strokeWidth="6" strokeLinejoin="round" />}
      {gable && !facing && <polygon points={`${x - out / 2},${eaves + 2} ${x - out / 2},${top} ${right + out / 2},${top} ${right + out / 2},${eaves + 2}`} fill={roof} />}
      {look.roofForm === "hipped" && !look.roofProfile && <polygon points={`${x - out},${eaves + 2} ${x + 26},${top} ${right - 26},${top} ${right + out},${eaves + 2}`} fill={roof} />}
      {look.roofProfile === "mansard" && <polygon points={`${x - 4},${eaves + 1} ${x + 5},${eaves - 24} ${x + 26},${eaves - 32} ${right - 26},${eaves - 32} ${right - 5},${eaves - 24} ${right + 4},${eaves + 1}`} fill={roof} />}
      {look.roofProfile === "gablet" && <path d={`M${x - out - 3} ${eaves + 1}Q${x + 6} ${eaves - 5} ${x + 22} ${eaves - rise * 0.5}L${x + 20} ${top}H${right - 20}L${right - 22} ${eaves - rise * 0.5}Q${right - 6} ${eaves - 5} ${right + out + 3} ${eaves + 1}V${eaves + 4}H${x - out - 3}Z`} fill={roof} />}
      {look.roofForm === "flat" && <rect x={x - (look.eaves === "deep" ? out : 3)} y={eaves - 5} width={w + (look.eaves === "deep" ? out : 3) * 2} height="6" fill={look.trim === "classical" ? STONE : look.eaves === "deep" ? roof : wall} />}
      {look.roofForm === "flat" && look.trim === "classical" && <path d={`M${x} ${eaves - 9}H${right}`} stroke={STONE} strokeWidth="7" strokeDasharray="1.6 1.8" />}
      {look.trim === "classical" && <path d={`M${x - 3} ${eaves + 1.5}H${right + 3}M${x} ${floor - 1}H${right}`} stroke={STONE} strokeWidth="2.5" />}
      {parts.dormers && [x + 20, 93, right - 34].map((d) => <g key={d}><polygon points={`${d - 2},${eaves - 15} ${d + 7},${eaves - 22} ${d + 16},${eaves - 15}`} fill={STONE} /><rect x={d} y={eaves - 15} width="14" height="13" fill={LIT} stroke={STONE} strokeWidth="2.5" /></g>)}

      {upper.map((u) => pane(u, eaves + 7, 13, 13))}
      {[x + 10, x + 32, right - 46, right - 24].map((u) => pane(u, floor + 5, 13, 14))}
      {parts.bay && <path d={`M${x + 6} ${ground}V${eaves + 4}H${x + 30}V${ground}Z`} fill={wall} stroke={STONE} strokeWidth="1.5" />}
      {parts.bay && [eaves + 8, floor + 5].map((y) => <g key={y}><rect x={x + 9} y={y} width="18" height="13" fill={LIT} stroke={frame} strokeWidth="1.6" /><path d={`M${x + 14} ${y}v13M${x + 22} ${y}v13`} stroke={frame} strokeWidth="1.4" /></g>)}
      {arched ? <path d="M93 98V80a7 7 0 0 1 14 0V98Z" fill={door} /> : <rect x="93" y={floor + 4} width="14" height={ground - floor - 4} fill={door} />}

      {parts.balcony && (
        <g stroke="#6b4a2c">
          <rect x={100 - span(parts.balcony.width) / 2} y={floor - 12} width={span(parts.balcony.width)} height="12" fill="#8c6a49" strokeWidth="1" />
          <path d={`M${100 - span(parts.balcony.width) / 2} ${floor - 6}H${100 + span(parts.balcony.width) / 2}`} strokeWidth="9" strokeDasharray="1 3" />
        </g>
      )}
      {porch?.style === "portico" && (
        <g>
          {posts(half > 40 ? 6 : 4, eaves + 4, 4.5, "#fbf8f1")}
          <rect x={100 - half} y={eaves - 1} width={half * 2} height="6" fill="#fbf8f1" />
          {porch.roof === "gabled" && <polygon points={`${100 - half - 3},${eaves - 1} 100,${eaves - 16} ${100 + half + 3},${eaves - 1}`} fill="#fbf8f1" stroke="#cfc8b8" strokeWidth="1" />}
        </g>
      )}
      {porch?.style === "columns" && <g>{posts(2, floor + 2, 4, "#fbf8f1")}<rect x={100 - half} y={floor - 2} width={half * 2} height="5" fill="#fbf8f1" /></g>}
      {porch?.style === "canopy" && <rect x={100 - half} y={floor} width={half * 2} height="3" fill={roof} />}
      {porch?.style === "veranda" && <g>{posts(half > 45 ? 6 : 4, floor + 1, 2.4, "#6b4a2c")}<polygon points={`${100 - half},${floor - 7} ${100 + half},${floor - 7} ${100 + half + 5},${floor + 2} ${100 - half - 5},${floor + 2}`} fill={roof} /><rect x={100 - half} y={ground - 2.5} width={half * 2} height="2.5" fill="#8c6a49" /></g>}
      {porch && !porch.style && <g>{posts(2, floor + 3, 2, frame)}<polygon points={`${100 - half - 2},${floor + 3} 100,${floor - 8} ${100 + half + 2},${floor + 3}`} fill={roof} /></g>}
    </svg>
  );
}
