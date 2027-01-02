"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLayoutEffect, useRef, useState } from "react";
import type { AgentPhoto } from "@/domain/agent/request";
import { PROMPT_MAX_LENGTH } from "@/domain/brief/fromPrompt";
import { EXTERIOR_PRESET_GROUPS, EXTERIOR_PRESETS } from "@/domain/project/exterior";
import { CloseIcon } from "@/components/ui/icons";
import { StyleArt } from "@/editor/components/present/StyleArt";
import { SegmentedControl } from "@/components/ui/controls";
import { HOUSE_SIZES, type OutsideStart } from "../drafts";
import { editorHref, startDesigning } from "../library";
import { preparePhoto } from "../photo";
import { createHouseFromHome, type HomeStart } from "../startHouse";
import { drawHref, newProjectHref, showHomeNotice } from "../ui";

/** Starts a house and opens it on the Exterior tab; `busy` names what's being started, so only that control shows it. */
function useStartHouse() {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  // Home stays mounted (hidden) once the editor opens, so clear busy when hidden.
  useLayoutEffect(() => () => setBusy(null), []);
  const start = async (what: string, values: HomeStart) => {
    if (busy) return;
    setBusy(what);
    try {
      const { id, tab } = await createHouseFromHome(values);
      router.push(editorHref(id, tab));
    } catch (error) {
      showHomeNotice("error", `Couldn't start your house: ${(error as Error).message || "unknown problem"}`);
      setBusy(null);
    }
  };
  /** An empty house, opened on Layout's plot or its rooms. */
  const open = async (what: "map" | "rooms") => {
    if (busy) return;
    setBusy(what);
    try {
      router.push(editorHref(await startDesigning(), what));
    } catch (error) {
      showHomeNotice("error", `Couldn't start your house: ${(error as Error).message || "unknown problem"}`);
      setBusy(null);
    }
  };
  return { busy, start, open };
}

/**
 * Home's hero, over the house at dusk: one box to describe a house in, and
 * under it the five ways to start. "Build it" makes the house and opens it on
 * the outside, with the words sent to the chat; a photo goes with them.
 */
export function HomeHero() {
  const { busy, start, open } = useStartHouse();
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState<{ photo: AgentPhoto; previewUrl: string; name: string } | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const brief = useRef<HTMLTextAreaElement>(null);
  const ready = text.trim().length > 0 || !!photo;

  const pick = async (picked: File | undefined) => {
    if (!picked) return;
    setPhotoError(null);
    try {
      const prepared = await preparePhoto(picked);
      setPhoto({ ...prepared, name: picked.name });
    } catch (error) {
      setPhotoError((error as Error).message);
    }
  };

  return (
    <section className="home-start" aria-labelledby="hero-title">
      <h1 id="hero-title">Come home to something you designed</h1>
      <form
        className="start-box"
        data-testid="home-start"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void start("brief", { text, ...(photo ? { photo: photo.photo } : {}) });
        }}
      >
        {photo && (
          <div className="start-photo" data-testid="home-photo">
            {/* A data URL of the person's own photo: next/image adds nothing here. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo.previewUrl} alt="" />
            <span>{photo.name}</span>
            <button type="button" aria-label="Remove the photo" onClick={() => setPhoto(null)} data-testid="home-photo-remove">
              <CloseIcon width={16} height={16} />
            </button>
          </div>
        )}
        <div className="start-line">
          <textarea
            ref={brief}
            aria-label="Describe your house"
            rows={1}
            value={text}
            maxLength={PROMPT_MAX_LENGTH}
            placeholder={photo ? "Anything to change? (optional)" : "A brick house with a porch and a balcony"}
            data-testid="home-brief"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <button type="submit" className="btn btn-lg start-go" disabled={!ready || !!busy} aria-busy={busy === "brief"} data-testid="home-design-it">
            {busy === "brief" ? (photo ? "Reading your photo…" : "Building…") : "Build it"}
          </button>
        </div>
      </form>
      {photoError && (
        <p className="start-error" role="alert">
          {photoError}
        </p>
      )}
      <input
        ref={file}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        hidden
        data-testid="home-photo-input"
        onChange={(e) => {
          void pick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <div className="start-ways" role="group" aria-label="Ways to start">
        <button type="button" className="start-way" onClick={() => brief.current?.focus()} data-testid="start-describe">
          <strong>Describe it</strong>
          <span>Say it in a sentence</span>
        </button>
        <button type="button" className="start-way" onClick={() => file.current?.click()} data-testid="home-add-photo">
          <strong>Use a photo</strong>
          <span>Start from a house or room you love</span>
        </button>
        <a className="start-way" href="#styles" data-testid="start-outside">
          <strong>Just the outside</strong>
          <span>Pick a shape and a style</span>
        </a>
        <Link className="start-way" href={drawHref()} data-testid="start-draw">
          <strong>Draw your house</strong>
          <span>Any shape, then pick its rooms</span>
        </Link>
        <button type="button" className="start-way" onClick={() => void open("rooms")} disabled={!!busy} aria-busy={busy === "rooms"} data-testid="start-rooms">
          <strong>Start from the rooms</strong>
          <span>Count them, then pick a layout</span>
        </button>
      </div>
    </section>
  );
}

/** The quieter ways to start, under everything else on Home. */
export function OtherStarts() {
  const { busy, open } = useStartHouse();
  return (
    <nav className="other-starts" aria-label="Other ways to start">
      <span>Other ways to start:</span>
      <button type="button" className="link-button" onClick={() => void open("map")} disabled={!!busy} data-testid="home-site">
        I have a site
      </button>
      <Link href={newProjectHref("dimensions")} data-testid="start-dimensions">
        Enter your house&rsquo;s size
      </Link>
      <Link href={newProjectHref("import")} data-testid="start-import">
        Open a saved file
      </Link>
    </nav>
  );
}

const SHAPES = [
  { value: "rectangle", label: "Rectangle" },
  { value: "L", label: "L-shape" },
  { value: "T", label: "T-shape" },
  { value: "U", label: "U-shape" },
] as const;

/**
 * Starting from the outside, with no floor plan to think about: the house's
 * shape, size and storeys, then a card per style. Each card starts a house
 * with that look and opens it on the outside; the rooms inside are ordinary
 * ones, there to be changed later or left alone.
 */
export function StyleRow() {
  const { busy, start } = useStartHouse();
  const [outside, setOutside] = useState<OutsideStart>({ shape: "rectangle", size: "medium", storeys: 2 });
  const change = (part: Partial<OutsideStart>) => setOutside({ ...outside, ...part });
  return (
    <>
    <div className="outside-start" data-testid="outside-start">
      <SegmentedControl label="Shape" value={outside.shape} options={[...SHAPES]} onChange={(shape) => change({ shape })} testIdPrefix="start-shape" />
      <SegmentedControl label="Size" value={outside.size} options={HOUSE_SIZES.map((s) => ({ value: s.id, label: s.label }))} onChange={(size) => change({ size })} testIdPrefix="start-size" />
      <SegmentedControl
        label="Storeys"
        value={String(outside.storeys)}
        options={[
          { value: "1", label: "1 storey" },
          { value: "2", label: "2 storeys" },
        ]}
        onChange={(n) => change({ storeys: n === "1" ? 1 : 2 })}
        testIdPrefix="start-storeys"
      />
    </div>
    <div className="style-groups" data-testid="style-row">
    {EXTERIOR_PRESET_GROUPS.map((group) => (
    <section key={group.label} aria-label={group.label}>
    <h3 className="style-group-name">{group.label}</h3>
    <div className="style-grid">
      {group.ids.map((id) => (
        <button key={id} type="button" className="home-card style-card" disabled={!!busy} aria-busy={busy === id} onClick={() => void start(id, { preset: id, outside })} data-testid={`home-style-${id}`}>
          <StyleArt id={id} className="style-art" />
          <span className="style-card-body">
            <span className="card-title">{busy === id ? "Setting up…" : EXTERIOR_PRESETS[id].label}</span>
            <span className="card-meta">{EXTERIOR_PRESETS[id].blurb}</span>
          </span>
        </button>
      ))}
    </div>
    </section>
    ))}
    </div>
    </>
  );
}
