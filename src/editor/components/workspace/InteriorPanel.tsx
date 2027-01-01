"use client";

import { roomBounds } from "@/domain/design/analysis";
import { floorIndex, floorLabel, floorsOf, levelOf } from "@/domain/plan/levels";
import type { PlanDocument } from "@/domain/plan/types";
import { Button, IconButton } from "@/components/ui/controls";
import { SofaIcon, SparkleIcon, WalkIcon } from "@/components/ui/icons";
import { useAreaText } from "@/components/units";
import { roomRegion } from "@/domain/design/analysis";
import { editor, useAssistantState, useDocumentState, useSessionState } from "../../state/editor";
import { only3d } from "../../state/stores";
import { enterRoom } from "./inside";
import { RoomPhotoButton } from "../assistant/RoomPhotoButton";
import { toolController } from "../../tools/instance";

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
  const over3d = useSessionState(only3d);
  const areaText = useAreaText();
  const ai = useAssistantState((s) => s.available === "yes");
  if (!shown) return null;
  return (
    <aside className="interior-panel floating" aria-label="Rooms" data-testid="interior-panel">
      <h2 className="panel-title">Inside your house</h2>
      <p className="field-hint">{over3d ? "Click a room to step inside and design it." : "Pick a room to choose its style, paint, floor and furniture, or step inside it."}</p>
      {floorsOf(plan).map((level, _, floors) => (
        <section key={level.id} className="interior-floor">
          {floors.length > 1 && <h3 className="tree-floor">{floorLabel(plan, floorIndex(plan, level.id) ?? 0)}</h3>}
          <ul>
            {Object.values(level.rooms).map((room) => {
              const region = roomRegion(level, room.id);
              return (
                <li key={room.id} className="room-row">
                  <button type="button" className="tree-row" onClick={() => (over3d ? enterRoom(room.id) : pickRoom(plan, room.id))} data-testid="interior-room">
                    <span>{room.name}</span>
                    <span className="tree-meta">
                      {region ? areaText(region.clearArea, 0) : ""}
                    </span>
                  </button>
                  {!over3d && (
                  <IconButton label={`Step inside ${room.name}`} tooltipSide="left" onClick={() => enterRoom(room.id)} data-testid="interior-step-inside">
                    <WalkIcon width={18} height={18} />
                  </IconButton>
                  )}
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
