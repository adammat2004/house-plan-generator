"use client";

import { roomBounds } from "@/domain/design/analysis";
import { floorIndex, floorLabel, floorsOf, levelOf } from "@/domain/plan/levels";
import type { PlanDocument } from "@/domain/plan/types";
import { Button } from "@/components/ui/controls";
import { SofaIcon, SparkleIcon } from "@/components/ui/icons";
import { useAreaText } from "@/components/units";
import { roomRegion } from "@/domain/design/analysis";
import { editor, useAssistantState, useDocumentState, useSessionState } from "../../state/editor";
import { RoomPhotoButton } from "../assistant/RoomPhotoButton";
import { toolController } from "../../tools/instance";
import { MATERIAL_LABEL } from "../inspector/RoomInspector";

/** Picks a room and brings it into view, on its own floor. */
function pickRoom(plan: PlanDocument, roomId: string) {
  const level = levelOf(plan, roomId);
  if (!level) return;
  editor.setActiveLevel(level.id);
  editor.select({ kind: "room", id: roomId });
  const b = roomBounds(level, roomId);
  if (b) toolController.zoomTo({ minX: b.minX - 2, minY: b.minY - 2, maxX: b.maxX + 2, maxY: b.maxY + 2 }, true);
}

/**
 * Interior's panel while nothing is picked: every room, floor by floor, to
 * pick and dress (its style, paint, floor and furniture are in the room's
 * own panel), and furnishing the whole house in one style.
 */
export function InteriorPanel() {
  const shown = useSessionState((s) => s.mode === "interior" && !s.selection);
  const plan = useDocumentState((s) => s.history.present);
  const readOnly = useSessionState((s) => s.readOnly);
  const areaText = useAreaText();
  const ai = useAssistantState((s) => s.available === "yes");
  if (!shown) return null;
  return (
    <aside className="interior-panel floating" aria-label="Rooms" data-testid="interior-panel">
      <h2 className="panel-title">Inside your house</h2>
      <p className="field-hint">Pick a room to choose its style, paint, floor and furniture.</p>
      {floorsOf(plan).map((level, _, floors) => (
        <section key={level.id} className="interior-floor">
          {floors.length > 1 && <h3 className="tree-floor">{floorLabel(plan, floorIndex(plan, level.id) ?? 0)}</h3>}
          <ul>
            {Object.values(level.rooms).map((room) => {
              const region = roomRegion(level, room.id);
              return (
                <li key={room.id}>
                  <button type="button" className="tree-row" onClick={() => pickRoom(plan, room.id)} data-testid="interior-room">
                    <span>{room.name}</span>
                    <span className="tree-meta">
                      {room.floorMaterial ? `${MATERIAL_LABEL[room.floorMaterial]} · ` : ""}
                      {region ? areaText(region.clearArea, 0) : ""}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {!readOnly && ai && (
        <Button variant="primary" className="btn-block" onClick={() => editor.openDesignInside()} data-testid="interior-design-ai">
          <SparkleIcon width={16} height={16} /> Design the inside with AI
        </Button>
      )}
      {!readOnly && <RoomPhotoButton />}
      {!readOnly && (
        <Button className="btn-block" onClick={() => editor.openFurnishDialog()} data-testid="interior-furnish-style">
          <SofaIcon width={16} height={16} /> Furnish the house in a style
        </Button>
      )}
    </aside>
  );
}
