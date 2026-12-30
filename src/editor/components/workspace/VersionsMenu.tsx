"use client";

import { Menu } from "@/components/ui/controls";
import { ChevronDownIcon, CloseIcon, PlusIcon } from "@/components/ui/icons";
import { DEFAULT_APPEARANCE, type Appearance } from "@/domain/project/schema";
import { takesWallColour } from "@/domain/project/exterior";
import { DOOR_COLOUR, EXTERIOR, ROOF, WALL_COLOUR } from "@/editor/rendering/three/exteriorPalette";
import { editor, useDocumentState, useProjectState } from "../../state/editor";
import { versionOnShow } from "../../state/stores";
import { PlanThumbnail } from "../designer/PlanThumbnail";

const timeOf = (at: string) => {
  const d = new Date(at);
  const today = new Date().toDateString() === d.toDateString();
  return d.toLocaleString("en-GB", today ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

/**
 * Behind "Versions" in the top bar: the open plan's saved versions, oldest
 * first. Keep on an AI change saves one, named after what was asked; Save
 * version saves the design as it is now, the plan and the house's look.
 * Picking a version brings both back as one step, so Undo returns to where
 * you were.
 */
export function VersionsMenu() {
  const planId = useProjectState((s) => s.activePlanId);
  const versions = useProjectState((s) => s.versions).filter((v) => v.planId === planId);
  const present = useDocumentState((s) => s.history.present);
  const look = useProjectState((s) => s.appearance);
  const latest = versions.at(-1);
  const unsaved = !latest || !versionOnShow(latest, present, look);
  return (
    <Menu
      label="Versions"
      align="right"
      role="group"
      testId="versions-menu"
      className="versions-menu"
      summary={
        <span className="versions-summary">
          Versions{versions.length > 0 && <span className="versions-count">{versions.length}</span>} <ChevronDownIcon width={16} height={16} />
        </span>
      }
    >
      <ol className="versions-list">
        {!versions.length && <li className="versions-empty">Save the design as it is now, to come back to it later.</li>}
        {versions.map((v) => {
          const current = versionOnShow(v, present, look);
          return (
            <li key={v.id} className={`version${current ? " is-current" : ""}`}>
              <button
                type="button"
                className="version-open"
                aria-current={current || undefined}
                onClick={() => editor.restoreVersion(v.id)}
                title={current ? `${v.label}: on show now` : `Go back to “${v.label}”`}
                data-testid="version"
              >
                <PlanThumbnail level={v.document.levels[0]} plan={v.document} className="version-thumb" pad={0.4} />
                <span className="version-text">
                  <span className="version-label">{v.label}</span>
                  <span className="version-time">{current ? "On show" : timeOf(v.createdAt)}</span>
                </span>
                {v.appearance && <LookDots look={v.appearance} />}
              </button>
              <button type="button" className="version-delete" aria-label={`Delete version “${v.label}”`} onClick={() => editor.deleteVersion(v.id)}>
                <CloseIcon width={12} height={12} />
              </button>
            </li>
          );
        })}
      </ol>
      <button type="button" className="btn btn-secondary btn-sm versions-save" disabled={!unsaved} onClick={() => editor.saveVersion(`Saved ${timeOf(new Date().toISOString())}`)} data-testid="save-version">
        <PlusIcon width={14} height={14} /> {unsaved ? "Save version" : "Saved"}
      </button>
    </Menu>
  );
}

/** The version's walls, roof and front door as three dots, so versions that differ only in colour tell apart. */
function LookDots({ look }: { look: Appearance }) {
  const a = { ...DEFAULT_APPEARANCE, ...look };
  const walls = a.wallColour && takesWallColour(a.exterior) ? WALL_COLOUR[a.wallColour] : EXTERIOR[a.exterior];
  const dots = [
    { colour: walls, name: "Walls" },
    { colour: ROOF[a.roof], name: "Roof" },
    { colour: DOOR_COLOUR[a.doorColour ?? "white"], name: "Door" },
  ];
  return (
    <span className="version-look" aria-hidden data-testid="version-look">
      {dots.map((d) => (
        <span key={d.name} className="version-dot" style={{ background: d.colour }} title={d.name} />
      ))}
    </span>
  );
}
