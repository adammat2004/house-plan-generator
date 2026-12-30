import { COLOR, FALLBACK_DISPLAY } from "@/design/tokens";
import { PLAN_THEME as T } from "./konva/theme";

/**
 * The presentation image: the house from the street and its plan in the
 * garden, as captured from the stage, laid on a page with a title block and
 * a scale bar along the bottom. Everything is in the plan picture's own pixels.
 */

/** The title block, white like the page it may be printed on. */
const PAGE = "#ffffff";

const BAR_LENGTHS = [1, 2, 5, 10, 20, 50, 100];

/** A round length for a scale bar about `target` pixels long, m. */
export function scaleBarLength(metresPerPixel: number, target: number): number {
  const want = metresPerPixel * target;
  return BAR_LENGTHS.reduce((best, l) => (Math.abs(Math.log(l / want)) < Math.abs(Math.log(best / want)) ? l : best));
}

let titleFace: string | null = null;

/** The title face (Sora), from the --font-display token once it's on the page. */
function titleFont(): string {
  if (titleFace) return titleFace;
  const value = typeof document === "undefined" ? "" : getComputedStyle(document.documentElement).getPropertyValue("--font-display").trim();
  titleFace = value || FALLBACK_DISPLAY;
  return titleFace;
}

export interface PresentationInfo {
  title: string;
  /** Size, rooms, floor and date, on one line. */
  subtitle: string;
  /** How many metres one pixel of the picture covers. */
  metresPerPixel: number;
}

interface Size {
  width: number;
  height: number;
}

/** The house picture's shape beside or above the plan, width over height. */
const HOUSE_SHAPE = 3 / 2;

/** Where the house and the plan go: side by side with a tall or squarish plan, one above the other with a wide one. The plan is never scaled, so its scale bar holds. */
export function presentationLayout(plan: Size): { width: number; height: number; house: Size & { x: number; y: number }; plan: { x: number; y: number } } {
  if (plan.width / plan.height > 1.3) {
    const height = Math.round(plan.width / HOUSE_SHAPE);
    return { width: plan.width, height: height + plan.height, house: { x: 0, y: 0, width: plan.width, height }, plan: { x: 0, y: height } };
  }
  const width = Math.round(plan.height * HOUSE_SHAPE);
  return { width: width + plan.width, height: plan.height, house: { x: 0, y: 0, width, height: plan.height }, plan: { x: width, y: 0 } };
}

type Picture = CanvasImageSource & Size;

/** The page; the plan alone when there's no picture of the house (3D can't be drawn here). */
export function composePresentation(image: Picture, info: PresentationInfo, house: Picture | null = null): HTMLCanvasElement | null {
  const layout = house && presentationLayout(image);
  const W = layout ? layout.width : image.width;
  const H = layout ? layout.height : image.height;
  // Sizes below are for a picture 1200 px wide, scaled to this one.
  const u = W / 1200;
  const band = Math.round(104 * u);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H + band;
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.fillStyle = T.paper;
  g.fillRect(0, 0, W, H + band);
  if (house && layout) g.drawImage(house, layout.house.x, layout.house.y, layout.house.width, layout.house.height);
  g.drawImage(image, layout?.plan.x ?? 0, layout?.plan.y ?? 0);

  g.fillStyle = PAGE;
  g.fillRect(0, H, W, band);
  g.fillStyle = "#e2d9d0";
  g.fillRect(0, H, W, Math.max(1, Math.round(u)));

  const pad = 32 * u;
  const room = W - 2 * pad - 260 * u;
  g.textBaseline = "alphabetic";
  g.textAlign = "left";
  g.fillStyle = COLOR["plan-ink"];
  g.font = `600 ${28 * u}px ${titleFont()}`;
  g.fillText(info.title, pad, H + 50 * u, room);
  g.fillStyle = COLOR["plan-ink-2"];
  g.font = `400 ${15 * u}px ${T.fontFamily}`;
  g.fillText(info.subtitle, pad, H + 78 * u, room);

  // The scale bar, in five alternating parts, at the right.
  const metres = scaleBarLength(info.metresPerPixel, 200 * u);
  const length = metres / info.metresPerPixel;
  const x1 = W - pad;
  const x0 = x1 - length;
  const y = H + 40 * u;
  const h = 8 * u;
  for (let i = 0; i < 5; i++) {
    g.fillStyle = i % 2 ? PAGE : COLOR["plan-ink"];
    g.fillRect(x0 + (length / 5) * i, y, length / 5, h);
  }
  g.strokeStyle = COLOR["plan-ink"];
  g.lineWidth = Math.max(1, u);
  g.strokeRect(x0, y, length, h);
  g.fillStyle = COLOR["plan-ink-2"];
  g.font = `500 ${12 * u}px ${T.fontFamily}`;
  g.textAlign = "left";
  g.fillText("0", x0, y + h + 18 * u);
  g.textAlign = "right";
  g.fillText(`${metres} m`, x1, y + h + 18 * u);
  return canvas;
}
