import { deriveLevelGeometry } from "../geometry/derive";
import type { Rect } from "../geometry/vector";
import { pointAtParam } from "../geometry/walls";
import { inRoof } from "./catalog";
import type { ExteriorElement, Level } from "../plan/types";

/** The ground a porch, chimney or balcony covers, out from its wall's outside face; null for what lies in the roof, over the house. */
export function elementRect(level: Level, element: ExteriorElement): Rect | null {
  const axis = deriveLevelGeometry(level).axes.get(element.wallId);
  if (!axis || !("depth" in element) || inRoof(element.kind)) return null;
  // Outside walls run counterclockwise, so the outside is to the right of the axis.
  const at = (s: number, d: number) => {
    const p = pointAtParam(axis, s);
    return { x: p.x - axis.normal.x * d, y: p.y - axis.normal.y * d };
  };
  const face = axis.wall.thickness / 2;
  const [a, b] = [at(element.offset, face), at(element.offset + element.width, face + element.depth)];
  return { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) };
}
