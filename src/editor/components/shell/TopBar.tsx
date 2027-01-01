"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Logo } from "@/components/brand";
import { Menu, MenuItem, SegmentedControl } from "@/components/ui/controls";
import { ArrowRightIcon, ChevronDownIcon, CloudIcon, CubeIcon, DrawIcon, ImageIcon, SofaIcon } from "@/components/ui/icons";
import { editor, useProjectState, useSessionState } from "../../state/editor";
import { useSaveStatus } from "../../state/saveStatus";
import { LAYOUT_PAGES, placeOf, PLACES, STEP_UNAVAILABLE, stepAvailable, stepOf } from "../../state/steps";
import { inRefine } from "../../state/stores";
import { setPresentTab, usePresentTab } from "../present/presentTabs";
import { InteriorJobMenu } from "../workspace/InteriorJobMenu";
import { VersionsMenu } from "../workspace/VersionsMenu";
import { UndoRedo } from "./CanvasControls";
import { exportProjectFile } from "./exports";
import { chooseView, goToStep, openPlace, placeAvailable } from "./tools";

export interface TopBarActions {
  onNew: () => void;
  onHouse: () => void;
  onImport: () => void;
  onRecover: () => void;
}

/**
 * The project bar: whose house this is on the left, the app's four places
 * (Layout, Outside, Inside, Finish) in the centre, and on the right undo, the
 * saved versions and the one button that carries on to the next place. This
 * is the only navigation outside Layout's own pages.
 */
export function TopBar(actions: TopBarActions) {
  const outside = useSessionState((s) => s.mode === "exterior");
  return (
    <header className="top-bar" data-chrome={outside ? "top" : undefined}>
      <div className="top-bar-start">
        <Link href="/" className="brand" aria-label="All projects" data-tooltip="All projects" data-tooltip-side="bottom" data-testid="home-link">
          <Logo size={30} />
        </Link>
        <div className="project-title">
          <ProjectName />
          <ProjectMenu {...actions} />
        </div>
        <SaveStatus />
      </div>
      <PlaceTabs />
      <div className="top-bar-end">
        <InteriorJobMenu />
        <History />
        <NextPlace />
      </div>
    </header>
  );
}

/** Undo, redo and the saved versions: one set, in the same corner everywhere a plan is on show. */
function History() {
  const shown = useSessionState((s) => !s.readOnly && (inRefine(s) || s.workspace === "review" || s.workspace === "site"));
  const versions = useSessionState((s) => !s.readOnly && inRefine(s));
  const outside = useSessionState((s) => s.mode === "exterior");
  if (!shown) return null;
  return (
    <div className="top-history" role="toolbar" aria-label="History">
      <UndoRedo outside={outside} />
      {versions && <VersionsMenu />}
    </div>
  );
}

/** Carries on to the next place. Layout's pages before the floor plan have their own way on, so it waits for the plan. */
function NextPlace() {
  const place = useSessionState(placeOf);
  const refining = useSessionState(inRefine);
  const next = PLACES[PLACES.findIndex((p) => p.id === place) + 1];
  if (!next || !refining) return null;
  return (
    <button type="button" className="btn btn-primary next-place" onClick={() => openPlace(next.id)} data-testid="next-place">
      Next: {next.label} <ArrowRightIcon width={16} height={16} />
    </button>
  );
}

function ProjectMenu({ onNew, onHouse, onImport, onRecover }: TopBarActions) {
  const { previousAvailable } = useSaveStatus();
  return (
    <Menu label="Project menu" testId="file-menu" className="project-menu" summary={<ChevronDownIcon width={18} height={18} />}>
      <MenuItem onSelect={onHouse} data-testid="house-settings">
        House dimensions…
      </MenuItem>
      <MenuItem onSelect={onNew}>New house…</MenuItem>
      <hr />
      <MenuItem onSelect={onImport} data-testid="import-json">
        Open project file…
      </MenuItem>
      <MenuItem onSelect={exportProjectFile} data-testid="save-project-file">
        Download project file
      </MenuItem>
      <MenuItem onSelect={onRecover} disabled={!previousAvailable}>
        Restore previous autosave
      </MenuItem>
    </Menu>
  );
}

function ProjectName() {
  const name = useProjectState((s) => s.name);
  return (
    <input
      className="doc-name"
      aria-label="Project name"
      defaultValue={name}
      key={name}
      maxLength={200}
      size={Math.min(Math.max(name.length, 8), 32)}
      onBlur={(e) => {
        const value = e.currentTarget.value;
        if (editor.renameProject(value) !== true) e.currentTarget.value = name;
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          e.currentTarget.value = name;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

const PLACE_MODE = { layout: "plan", outside: "exterior", inside: "interior", finish: "finish" } as const;

/** The four places. All but Layout wait for a plan. */
function PlaceTabs() {
  const place = useSessionState(placeOf);
  // Re-render when plans arrive, so the tabs light up.
  useProjectState((s) => s.plans.length);
  useProjectState((s) => s.sizing?.footprint);
  return (
    <nav className="mode-tabs" aria-label="Places">
      {PLACES.map(({ id, label, key }) => {
        const available = placeAvailable(id);
        return (
          <button
            key={id}
            type="button"
            className={place === id ? "is-current" : undefined}
            aria-current={place === id ? "page" : undefined}
            aria-disabled={!available || undefined}
            data-tooltip={available ? `${label}  ${key}` : STEP_UNAVAILABLE}
            data-tooltip-side="bottom"
            onClick={() => openPlace(id)}
            data-testid={`mode-${PLACE_MODE[id]}`}
          >
            {label}
          </button>
        );
      })}
    </nav>
  );
}

/** Layout's pages: the plot, the rooms, the layouts made from them, and the floor plan. Those with nothing to show yet are dimmed and say why. */
function LayoutPages() {
  const current = useSessionState(stepOf);
  const plans = useProjectState((s) => s.plans);
  const sizing = useProjectState((s) => s.sizing);
  return (
    <nav className="layout-pages" aria-label="Layout">
      {LAYOUT_PAGES.map(({ id, label }) => {
        const available = stepAvailable({ plans, sizing }, id);
        const isCurrent = id === current;
        return (
          <button
            key={id}
            type="button"
            className={isCurrent ? "is-current" : undefined}
            aria-current={isCurrent ? "step" : undefined}
            aria-disabled={!available || undefined}
            data-tooltip={available ? undefined : STEP_UNAVAILABLE}
            data-tooltip-side="bottom"
            onClick={() => goToStep(id)}
            data-testid={`step-${id}`}
          >
            {label}
          </button>
        );
      })}
    </nav>
  );
}

type Shown = "furnished" | "3d" | "gallery" | "elevations";

const VIEWS: Record<Shown, { label: string; Icon: typeof SofaIcon }> = {
  furnished: { label: "Plan", Icon: SofaIcon },
  "3d": { label: "3D", Icon: CubeIcon },
  gallery: { label: "Photos", Icon: ImageIcon },
  elevations: { label: "Drawings", Icon: DrawIcon },
};
const INSIDE_VIEWS: Shown[] = ["furnished", "3d"];
const FINISH_VIEWS: Shown[] = ["furnished", "3d", "gallery", "elevations"];

/** What's on show in Inside (the furnished plan or 3D) and in Finish (those, photos and drawings). Layout and Outside each have one view. */
function ViewSwitch({ views }: { views: Shown[] }) {
  const show3d = useSessionState((s) => s.show3d);
  const tab = usePresentTab();
  return (
    <SegmentedControl
      label="View"
      size="md"
      className="plan-view-switch"
      value={!show3d ? "furnished" : tab}
      options={views.map((v) => {
        const { label, Icon } = VIEWS[v];
        return {
          value: v,
          label: (
            <span className="view-choice">
              <Icon width={16} height={16} />
              <span className="view-label">{label}</span>
            </span>
          ),
        };
      })}
      onChange={(v) => {
        if (v === "furnished") return chooseView("furnished");
        chooseView("3d");
        setPresentTab(v);
      }}
      testIdPrefix="view"
    />
  );
}

function SaveStatus() {
  const { status } = useSaveStatus();
  const now = useNow(status.state === "saved" ? 15_000 : null);
  const [text, detail] =
    status.state === "saved"
      ? ["Saved on this device", `Saved in this browser ${ago(now - status.at)}. Download a backup to keep a copy elsewhere.`]
      : status.state === "saving"
        ? ["Saving…", "Saving to this browser"]
        : status.state === "pending"
          ? ["Unsaved changes", "Changes will save in a moment"]
          : status.state === "idle"
            ? ["Not saved", "Not saved yet"]
            : ["Couldn't save", "Your browser's storage is full or blocked (private browsing?). Download a backup to keep your house."];
  return (
    <div className={`save-status save-${status.state}`} role="status" aria-live="polite" data-testid="save-status" data-tooltip={detail} data-tooltip-side="bottom">
      <CloudIcon width={18} height={18} />
      <span className="save-text">{text}</span>
      {status.state === "error" && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={exportProjectFile} data-testid="save-error-backup">
          Download backup
        </button>
      )}
    </div>
  );
}

const ago = (ms: number) => {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours} hr${hours === 1 ? "" : "s"} ago`;
};

/** The current time, refreshed every `interval` ms while one is given. */
function useNow(interval: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (interval === null) return;
    const t = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(t);
  }, [interval]);
  return now;
}

/** Over the canvas: Layout's pages in Layout, and the view to look at in Inside and Finish. Outside is always the house in 3D, so it has none. */
export function PlanBar() {
  const place = useSessionState(placeOf);
  if (place === "outside") return null;
  return (
    <div className="plan-bar" data-testid="plan-bar">
      {place === "layout" ? <LayoutPages /> : <ViewSwitch key={place} views={place === "inside" ? INSIDE_VIEWS : FINISH_VIEWS} />}
    </div>
  );
}
