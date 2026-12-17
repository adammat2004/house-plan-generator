"use client";

import { CloseIcon, PlusIcon } from "@/components/ui/icons";
import { editor, useDocumentState, useProjectState } from "../../state/editor";
import { PlanThumbnail } from "../designer/PlanThumbnail";

const timeOf = (at: string) => {
  const d = new Date(at);
  const today = new Date().toDateString() === d.toDateString();
  return d.toLocaleString("en-GB", today ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

/**
 * Along the bottom of the workspace: the open plan's saved versions, oldest
 * first. Keep on an AI change saves one, named after what was asked; Save
 * version saves the plan as it is now. Picking a version brings it back as
 * one step, so Undo returns to where you were.
 */
export function VersionsBar() {
  const planId = useProjectState((s) => s.activePlanId);
  const versions = useProjectState((s) => s.versions).filter((v) => v.planId === planId);
  const present = useDocumentState((s) => s.history.present);
  const latest = versions.at(-1);
  const unsaved = !latest || latest.document !== present;
  return (
    <section className="versions-bar" aria-label="Versions" data-testid="versions-bar">
      <h2 className="versions-title">Versions</h2>
      <ol className="versions-list">
        {!versions.length && <li className="versions-empty">Keep an AI change, or save a version, to come back to it here.</li>}
        {versions.map((v) => {
          const current = v.document === present;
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
    </section>
  );
}
