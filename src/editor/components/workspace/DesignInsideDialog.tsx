"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/controls";
import { SparkleIcon } from "@/components/ui/icons";
import { roomsToDesign } from "@/domain/interior/roomDesign";
import type { Id } from "@/domain/plan/types";
import { INTERIOR_STYLE_LABEL } from "@/domain/project/schema";
import { editor, interiorJobs, useDocumentState, useProjectState, useSessionState } from "../../state/editor";

/** Asks what the inside should be like, says what will happen, and starts the AI on it in the background. */
export function DesignInsideDialog() {
  const request = useSessionState((s) => s.designInside);
  return request ? <Dialog roomIds={request.roomIds} /> : null;
}

function Dialog({ roomIds }: { roomIds?: Id[] }) {
  const plan = useDocumentState((s) => s.history.present);
  const style = useProjectState((s) => s.appearance?.interiorStyle);
  const [wishes, setWishes] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const titleId = useId();
  const wishesId = useId();
  const rooms = roomsToDesign(plan, roomIds).map((r) => r.room);
  const one = rooms.length === 1 ? rooms[0] : null;
  const close = () => editor.closeDesignInside();
  const start = () => {
    const started = interiorJobs.start({ wishes, roomIds });
    if (started.ok) close();
    else setProblem(started.message);
  };
  return (
    <div className="dialog-backdrop">
      <form
        className="dialog design-inside"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="design-inside-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          start();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            close();
          }
        }}
      >
        <h2 id={titleId}>Design {roomIds && one ? one.name : "the inside"} with AI</h2>
        <div className="field">
          <label htmlFor={wishesId}>What would you like it to feel like?</label>
          <textarea
            id={wishesId}
            rows={3}
            maxLength={1000}
            autoFocus
            value={wishes}
            placeholder={style ? `Leave it empty for ${INTERIOR_STYLE_LABEL[style].toLowerCase()} rooms, or say more: dark green study, lots of oak…` : "Calm and warm, lots of oak, a dark green study… or leave it to me"}
            onChange={(e) => setWishes(e.target.value)}
            data-testid="design-inside-wishes"
          />
        </div>
        <p className="dialog-lead" data-testid="design-inside-summary">
          {rooms.length
            ? `I'll do ${one ? one.name : `${rooms.length} rooms, a few at a time`}, and you can carry on with the house meanwhile. New furniture takes the place of what's there. Rooms you change while I work are left alone, and you can put any room back.`
            : "There's no room here that I can design."}
        </p>
        {rooms.length > 0 && <p className="field-hint">Uses AI credit: one request for each room.</p>}
        {problem && (
          <p className="assistant-error" role="alert">
            {problem}
          </p>
        )}
        <div className="dialog-actions">
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={!rooms.length} data-testid="design-inside-start">
            <SparkleIcon width={16} height={16} /> Start designing
          </Button>
        </div>
      </form>
    </div>
  );
}
