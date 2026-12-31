"use client";

import { useEffect, useState } from "react";
import { PlusIcon } from "@/components/ui/icons";
import { moveStairsToHall, stairsOutOfHall } from "@/domain/design/moveStairs";
import { LIMITS } from "@/domain/plan/defaults";
import type { PlanDocument } from "@/domain/plan/types";
import { editor, useActiveLevel, useDocumentState, useSessionState } from "../../state/editor";
import { canEditPlan, inRefine, only3d } from "../../state/stores";
import { PlanThumbnail } from "../designer/PlanThumbnail";

/** Long enough after the last change that working out where the stairs could go doesn't hold up an edit, ms. */
const CHECK_AFTER = 800;

/**
 * The room stairs stand in when they'd be better in the hall and can move
 * there, or null. Finding out takes a moment, so it's done once for each
 * place the stairs stand, when the plan has been still for a while.
 */
function useStairsToMove(plan: PlanDocument, editable: boolean): string | null {
  const [checked, setChecked] = useState<{ key: string; can: boolean } | null>(null);
  const found = editable ? stairsOutOfHall(plan) : null;
  const key = found ? `${plan.id}:${JSON.stringify(found.staircase)}` : null;
  const known = checked?.key === key;
  useEffect(() => {
    if (!key || known) return;
    const timer = setTimeout(() => setChecked({ key, can: moveStairsToHall(plan, "check").ok }), CHECK_AFTER);
    return () => clearTimeout(timer);
  }, [key, known, plan]);
  return found && known && checked.can ? found.room.name : null;
}

/**
 * The house's floors, bottom left: each with a small drawing of it, the one
 * on show picked out, and "Add floor" where the plan can be edited. Looking
 * at another floor works everywhere the plan is shown, phones included.
 */
export function FloorCard() {
  const shown = useSessionState((s) => (inRefine(s) || s.workspace === "review" || s.workspace === "site") && !only3d(s));
  const editable = useSessionState(canEditPlan);
  const plan = useDocumentState((s) => s.history.present);
  const active = useActiveLevel();
  const stairsIn = useStairsToMove(plan, shown && editable);
  // A house of one floor, where nothing can be added, has nothing to choose between.
  if (!shown || (plan.levels.length < 2 && !editable)) return null;
  const full = plan.levels.length >= LIMITS.maxLevels;
  return (
    <div className="floor-card floating" aria-label="Floors">
      <div className="floor-rows" role="radiogroup" aria-label="Floor">
        {plan.levels.map((level) => {
          const on = level.id === active.id;
          return (
            <button
              key={level.id}
              type="button"
              role="radio"
              aria-checked={on}
              className={`floor-row${on ? " is-active" : ""}`}
              onClick={() => editor.setActiveLevel(level.id)}
              data-testid={`floor-${level.id}`}
            >
              <PlanThumbnail level={level} plan={plan} palette="finish" className="floor-thumb" pad={0.4} />
              <span className="floor-name">{level.name}</span>
            </button>
          );
        })}
      </div>
      {stairsIn && (
        <div className="floor-stairs">
          <p>The stairs are in {stairsIn}.</p>
          <button type="button" className="floor-add" data-tooltip="Makes space for them off the hall. The rooms upstairs may change to fit." data-tooltip-side="right" onClick={() => editor.moveStairsToHall()} data-testid="move-stairs">
            Move them to the hall
          </button>
        </div>
      )}
      {editable && (
        <button
          type="button"
          className="floor-add"
          aria-disabled={full || undefined}
          data-tooltip={full ? `A house can have at most ${LIMITS.maxLevels} floors` : "Add a floor above, with rooms and stairs"}
          data-tooltip-side="right"
          onClick={() => !full && editor.addFloor()}
          data-testid="add-floor"
        >
          <PlusIcon width={16} height={16} /> Add floor
        </button>
      )}
    </div>
  );
}
