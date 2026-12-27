"use client";

import Link from "next/link";
import { useId, useMemo, useState, type ReactNode } from "react";
import { SegmentedControl, Toggle } from "@/components/ui/controls";
import { ArrowRightIcon } from "@/components/ui/icons";
import { setAreaUnits, useAreaText, useImperial, useSquareFeet } from "@/components/units";
import { PROJECT_TEMPLATES, templateArea } from "@/domain/project/templates";
import { PlanThumbnail } from "@/editor/components/designer/PlanThumbnail";
import type { ProjectSummary } from "@/persistence/planStorage";
import { refreshLibrary, useLibrary } from "../library";
import { setProfileName, useProfileName } from "../profile";
import { newProjectHref, useHomeUi } from "../ui";
import { isUntouchedDraft } from "../drafts";
import { OpenBackup } from "./OpenBackup";
import { ProjectCard, ProjectCardSkeleton, StartDesigningButton, TemplateCard, useStartTemplate } from "./cards";
import { HomeHero, StyleRow } from "./HomeStart";
import { TemplateExterior, templatePreview } from "./illustrations";

const RECENT_COUNT = 4;

type Sort = "edited" | "name" | "created";

/** The library filtered by the header search, in the chosen order (the library lists most recently edited first). */
function useFilteredProjects(sort: Sort): { status: "loading" | "ready" | "error"; error: string | null; projects: ProjectSummary[]; query: string } {
  const { status, projects, error } = useLibrary((s) => s);
  const query = useHomeUi((s) => s.query.trim().toLowerCase());
  const filtered = useMemo(() => {
    // Drafts nobody has started on yet ("Start designing" reopens them) aren't listed.
    const real = projects.filter((p) => !(p.project && isUntouchedDraft(p.project)));
    const list = query ? real.filter((p) => p.name.toLowerCase().includes(query)) : real;
    if (sort === "name") list.sort((a, b) => a.name.localeCompare(b.name));
    if (sort === "created") list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return list;
  }, [projects, query, sort]);
  return { status, error, projects: filtered, query };
}

export function SectionHeader({ title, href, linkLabel }: { title: string; href?: string; linkLabel?: string }) {
  return (
    <div className="section-header">
      <h2>{title}</h2>
      {href && (
        <Link href={href} className="section-link">
          {linkLabel}
          <ArrowRightIcon width={17} height={17} />
        </Link>
      )}
    </div>
  );
}

function ProjectGrid({ limit, sort = "edited" }: { limit?: number; sort?: Sort }) {
  const { status, projects, query } = useFilteredProjects(sort);
  if (status === "loading") {
    return (
      <div className="card-grid" aria-busy="true">
        {Array.from({ length: limit ?? RECENT_COUNT }, (_, i) => (
          <ProjectCardSkeleton key={i} />
        ))}
      </div>
    );
  }
  if (status === "error") {
    return (
      <div className="empty-state" role="alert">
        <strong>Couldn&rsquo;t read your saved projects in this browser</strong>
        <span>Projects are kept in this browser, so private windows or blocked site data can hide them.</span>
        <button type="button" className="btn btn-secondary" onClick={() => void refreshLibrary()}>
          Try again
        </button>
      </div>
    );
  }
  if (projects.length === 0) {
    return query ? (
      <div className="empty-state" data-testid="no-results">
        <strong>No projects match &ldquo;{query}&rdquo;</strong>
        <span>Try a different name, or start a new project.</span>
      </div>
    ) : (
      <div className="empty-state" data-testid="no-projects">
        <strong>No projects yet</strong>
        <span>Choose your rooms and you&rsquo;ll have five floor plans in seconds.</span>
        <StartDesigningButton className="btn btn-primary btn-md" />
        <Link href="/start/describe" data-testid="home-describe">
          Or describe your dream home
        </Link>
      </div>
    );
  }
  const shown = limit && !query ? projects.slice(0, limit) : projects;
  return (
    <div className="card-grid" data-testid="project-grid">
      {shown.map((p) => (
        <ProjectCard key={p.id} project={p} />
      ))}
    </div>
  );
}

export function TemplateRow({ limit }: { limit?: number }) {
  const { busy, start } = useStartTemplate();
  return (
    <div className="card-grid">
      {PROJECT_TEMPLATES.slice(0, limit).map((t) => (
        <TemplateCard key={t.id} template={t} busy={busy === t.id} onStart={() => void start(t)} />
      ))}
    </div>
  );
}

export function HomeDashboard() {
  const query = useHomeUi((s) => s.query.trim());
  // Your houses shows once there's something in it (or while it's loading, or a search is on).
  const showRecent = useLibrary((s) => s.status !== "ready" || s.projects.some((p) => !(p.project && isUntouchedDraft(p.project))));
  return (
    <>
      <HomeHero />

      {query && (
        <section className="home-section" aria-label="Search results">
          <SectionHeader title="Search results" href="/projects" linkLabel="View all" />
          <ProjectGrid limit={RECENT_COUNT} />
        </section>
      )}

      <section className="home-section" id="styles" aria-labelledby="styles-title">
        <div className="section-header">
          <h2 id="styles-title">Start from a style</h2>
        </div>
        <StyleRow />
      </section>

      {showRecent && !query && (
        <section className="home-section" aria-label="Your houses">
          <SectionHeader title="Your houses" href="/projects" linkLabel="View all" />
          <ProjectGrid limit={RECENT_COUNT} />
        </section>
      )}

      <nav className="other-starts" aria-label="Other ways to start">
        <span>Other ways to start:</span>
        <StartDesigningButton className="link-button" label="Pick your rooms first" />
        <Link href={newProjectHref("scratch")} data-testid="start-scratch">
          Draw it yourself
        </Link>
        <Link href={newProjectHref("dimensions")} data-testid="start-dimensions">
          Enter your house&rsquo;s size
        </Link>
        <Link href={newProjectHref("import")} data-testid="start-import">
          Open a saved file
        </Link>
      </nav>

      <section className="home-section">
        <SectionHeader title="Or start from a floor plan" href="/templates" linkLabel="Browse all" />
        <TemplateRow limit={4} />
      </section>
    </>
  );
}

export function PageTitle({ title, lead, children }: { title: string; lead?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-title">
      <div>
        <h1>{title}</h1>
        {lead && <p>{lead}</p>}
      </div>
      {children}
    </div>
  );
}

export function AllProjectsPage() {
  const status = useLibrary((s) => s.status);
  const count = useLibrary((s) => s.projects.length);
  const [sort, setSort] = useState<Sort>("edited");
  const sortId = useId();
  return (
    <>
      <PageTitle title="Projects" lead={status === "ready" ? `${count} project${count === 1 ? "" : "s"} saved in this browser` : "\u00a0"}>
        <div className="sort-control">
          <label htmlFor={sortId}>Sort by</label>
          <select id={sortId} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="edited">Last edited</option>
            <option value="name">Name</option>
            <option value="created">Date created</option>
          </select>
        </div>
        <OpenBackup />
      </PageTitle>
      <p className="field-hint">Projects live only on this device. Use “Download backup” on a project’s menu to keep a copy.</p>
      <ProjectGrid sort={sort} />
    </>
  );
}

export function TemplatesPage() {
  const { busy, start } = useStartTemplate();
  const areaText = useAreaText();
  return (
    <>
      <PageTitle title="Templates" lead="Start from a complete ground-floor layout, then change anything: walls, rooms, doors and windows all stay editable." />
      <div className="template-list">
        {PROJECT_TEMPLATES.map((t) => {
          const plan = templatePreview(t);
          return (
            <article key={t.id} className="home-card template-detail">
              <div className="template-detail-media">
                <TemplateExterior style={t.style} />
                <div className="plan-paper">{plan && <PlanThumbnail level={plan.levels[0]} plan={plan} palette="warm" className="card-plan" pad={0.6} detail />}</div>
              </div>
              <div className="template-detail-body">
                <h2>{t.name}</h2>
                <p>{t.description}</p>
                <dl>
                  <div>
                    <dt>Footprint</dt>
                    <dd>
                      {t.width} × {t.depth} m
                    </dd>
                  </div>
                  <div>
                    <dt>Area</dt>
                    <dd>{areaText(templateArea(t))}</dd>
                  </div>
                  <div>
                    <dt>Rooms</dt>
                    <dd>
                      {t.brief.bedrooms} bed · {t.brief.bathrooms} bath
                    </dd>
                  </div>
                </dl>
                <button type="button" className="btn btn-primary btn-md" disabled={!!busy} onClick={() => void start(t)}>
                  {busy === t.id ? "Creating project…" : "Use this template"}
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}

/** What the app does, in the order most people meet it. */
const STEPS = [
  {
    title: "Start on Home",
    text: "Describe your house in a sentence or two, add a photo of one you like, or pick a style. It opens as a finished house, seen from the street. You can also pick your rooms first, draw it yourself or open a saved file.",
  },
  {
    title: "Shape the outside",
    text: "Exterior is the house in 3D. Choose its style, roof, walls, window frames and front door, or give one wall its own facing. Add storeys, extensions, windows, doors, porches, chimneys, dormers and balconies, and put a patio, driveway or garage in the garden. Photos and Drawings show the same house as pictures and elevations.",
  },
  {
    title: "Arrange the rooms",
    text: "Plan is the floor plan. Go back to your rooms and get five new layouts, or open one and move its walls, doors and rooms. See it as a 2D plan, in 3D or furnished.",
  },
  {
    title: "Finish the inside",
    text: "In Interior, pick a room to change its paint, floor and furniture, or add a photo of a room you like and build it in your house.",
  },
  {
    title: "Ask, keep and undo",
    text: "Ask for any change in the chat on the left. Pick a wall or a room first and it knows what you mean by “this”. Every change can be undone. Save a version to come back to it later.",
  },
  {
    title: "Take it with you",
    text: "Export has a presentation image with the house and its plan, a PDF, CAD and 3D files, and a project file to back up or open on another computer.",
  },
];

const PLAN_STEPS: Array<[string, string]> = [
  ["Plot", "The size of your plot, how much garden to leave and which way is north. You can skip it."],
  ["Rooms", "How many bedrooms, bathrooms and living spaces, the shape of the house, and one storey or two."],
  ["Layouts", "Five layouts drawn from your rooms, each with the house from the street and its plan."],
  ["Edit plan", "Click a room to rename, resize or swap it. Drag walls, doors and windows. Add furniture, floors and stairs."],
  ["Summary", "The rooms, finishes and things to check, all in one place."],
];

const OUTSIDE_TOOLS: Array<[string, string]> = [
  ["Add a part", "Drag it from the bar onto the house. It shows green where it fits and red where it doesn’t, and says why. Or click it to put it in the best place."],
  ["Move a part", "Drag it along the house. Click it to change its size or remove it in the panel on the right."],
  ["Storeys", "Plus adds a floor on top with its rooms, stairs and windows. Minus takes it off."],
  ["Extension", "Pull its handles to resize it, or drag it to another wall. It can have its own roof and walls. Whatever it hides comes back when you move or remove it."],
  ["Dormer", "Goes in a hipped or gabled roof, above a wall the roof slopes down to."],
  ["Balcony", "Goes upstairs, off a bedroom where there is one, with glass doors. Take it away and the window comes back."],
  ["Garden", "Patios, driveways and garages. Pull their handles to resize them, or drag them about. The terrace and drive already there can be changed or removed too."],
  ["Draw", "Mark a box on a wall, then choose what goes there or ask for it in words."],
];

const SHORTCUTS: Array<[string, string]> = [
  ["1 2 3 4 5", "Plot, Rooms, Layouts, Edit plan, Summary"],
  ["⇧1 ⇧2 ⇧3", "2D Plan, 3D View, Furnished"],
  ["V", "Select"],
  ["U", "Furniture"],
  ["R", "Rooms"],
  ["W", "Wall"],
  ["D", "Door"],
  ["N", "Window"],
  ["S", "Stairs, with two or more floors"],
  ["Page Up / Page Down", "The floor above or below"],
  ["L", "List of rooms and walls"],
  ["F", "Fit the plan to the screen"],
  ["⌘Z / ⇧⌘Z", "Undo / redo (Ctrl on Windows)"],
  ["Esc", "Cancel, or finish a wall"],
];

function Explained({ title, items }: { title: string; items: Array<[string, string]> }) {
  return (
    <section className="home-section">
      <SectionHeader title={title} />
      <dl className="explained-list home-card">
        {items.map(([name, text]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function HelpPage() {
  return (
    <>
      <PageTitle title="How it works" lead="From a few words to a house you can walk round. Everything saves as you go, in this browser." />
      <ol className="help-steps">
        {STEPS.map((s, i) => (
          <li key={s.title} className="home-card">
            <span className="help-step-number">{i + 1}</span>
            <div>
              <h2>{s.title}</h2>
              <p>{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
      <Explained title="The steps in Plan" items={PLAN_STEPS} />
      <Explained title="Building on the outside" items={OUTSIDE_TOOLS} />
      <section className="home-section">
        <SectionHeader title="Keyboard shortcuts" />
        <dl className="shortcut-list home-card">
          {SHORTCUTS.map(([keys, action]) => (
            <div key={action}>
              <dt>
                <kbd>{keys}</kbd>
              </dt>
              <dd>{action}</dd>
            </div>
          ))}
        </dl>
      </section>
      <p className="help-next">
        Prefer feet and inches? Change the units in <Link href="/settings">Settings</Link>. On a phone you can look round the house and change its colours and roof; building and editing need a computer.
      </p>
      <div className="help-cta">
        <StartDesigningButton />
      </div>
    </>
  );
}

export function SettingsPage() {
  const name = useProfileName();
  const count = useLibrary((s) => (s.status === "ready" ? s.projects.length : null));
  const sqft = useSquareFeet();
  const imperial = useImperial();
  const nameId = useId();
  return (
    <>
      <PageTitle title="Settings" />
      <section className="home-card settings-card">
        <h2>Profile</h2>
        <p className="settings-lead">Your name is shown in the sidebar. It stays in this browser.</p>
        <div className="field">
          <label htmlFor={nameId}>Display name</label>
          <input
            id={nameId}
            key={name}
            defaultValue={name}
            maxLength={60}
            placeholder="e.g. Alex Murphy"
            data-testid="profile-name"
            onBlur={(e) => setProfileName(e.currentTarget.value)}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        </div>
      </section>
      <section className="home-card settings-card">
        <h2>Units</h2>
        <p className="settings-lead">How lengths and areas are shown and typed. Plans are saved the same either way.</p>
        <SegmentedControl
          label="Units"
          value={imperial ? "imperial" : "metric"}
          options={[
            { value: "metric", label: "Metric (m)" },
            { value: "imperial", label: "Imperial (ft-in)" },
          ]}
          onChange={(u) => setAreaUnits(u === "imperial" ? "imperial" : "auto")}
          testIdPrefix="setting-units"
        />
        {!imperial && <Toggle label="Show square feet too" hint="e.g. 152 m² · 1,636 sq ft" checked={sqft} onChange={() => setAreaUnits(sqft ? "metric" : "both")} testId="setting-sqft" />}
      </section>
      <section className="home-card settings-card">
        <h2>Storage</h2>
        <p className="settings-lead">
          Projects are saved automatically in this browser{count !== null ? ` (${count} project${count === 1 ? "" : "s"})` : ""}. They aren&rsquo;t synced to other
          devices, and clearing site data removes them. To keep a copy, download a project file from a project&rsquo;s menu.
        </p>
      </section>
    </>
  );
}
