"use client";

import { useRouter } from "next/navigation";
import { useId, useLayoutEffect, useRef, useState } from "react";
import type { AgentPhoto } from "@/domain/agent/request";
import { PROMPT_MAX_LENGTH } from "@/domain/brief/fromPrompt";
import { EXTERIOR_PRESET_IDS, EXTERIOR_PRESETS, takesWallColour, type ExteriorPresetId } from "@/domain/project/exterior";
import { ArrowRightIcon, CloseIcon, ImageIcon, PinIcon } from "@/components/ui/icons";
import { DOOR_COLOUR, EXTERIOR, FRAMES, ROOF, WALL_COLOUR } from "@/editor/rendering/three/exteriorPalette";
import { SegmentedControl } from "@/components/ui/controls";
import { HOUSE_SIZES, type OutsideStart } from "../drafts";
import { editorHref, startDesigning } from "../library";
import { preparePhoto } from "../photo";
import { createHouseFromHome, type HomeStart } from "../startHouse";
import { showHomeNotice } from "../ui";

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
  return { busy, start, setBusy };
}

const EXAMPLE = "A 4 bed dormer bungalow, white render and slate, with a porch over the front door";

/**
 * Home's hero: one box to describe the house or add a photo of one you
 * like, beside a drawing of the kind of house you'll get. "Design it" makes
 * the house and opens it on the outside, with the words sent to the chat.
 */
export function HomeHero() {
  const router = useRouter();
  const { busy, start, setBusy } = useStartHouse();
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState<{ photo: AgentPhoto; previewUrl: string; name: string } | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const briefId = useId();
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

  const openSite = async () => {
    if (busy) return;
    setBusy("site");
    try {
      router.push(editorHref(await startDesigning(), "map"));
    } catch (error) {
      showHomeNotice("error", `Couldn't start your house: ${(error as Error).message || "unknown problem"}`);
      setBusy(null);
    }
  };

  return (
    <section className="home-start" aria-labelledby="hero-title">
      <div className="hero-copy">
        <p className="hero-eyebrow">Design it inside and out, just by asking</p>
        <h1 id="hero-title">Design the home you&rsquo;ll actually see from the road.</h1>
        <p className="hero-lede">Describe your house or add a photo of one you love. Change the roof, the walls, add a porch or a chimney, and see it in 3D as you talk.</p>
        <form
          className="start-box"
          data-testid="home-start"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) void start("brief", { text, ...(photo ? { photo: photo.photo } : {}) });
          }}
        >
          <label htmlFor={briefId}>Your house in a sentence</label>
          <textarea
            id={briefId}
            rows={2}
            value={text}
            maxLength={PROMPT_MAX_LENGTH}
            placeholder={EXAMPLE}
            data-testid="home-brief"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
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
          {photoError && (
            <p className="start-error" role="alert">
              {photoError}
            </p>
          )}
          <div className="start-actions">
            <div className="start-chips">
              <button type="button" className="start-chip" onClick={() => file.current?.click()} data-testid="home-add-photo">
                <ImageIcon width={16} height={16} />
                {photo ? "Change the photo" : "House or room photo"}
              </button>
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
              <button type="button" className="start-chip" onClick={() => void openSite()} disabled={!!busy} aria-busy={busy === "site"} data-testid="home-site">
                <PinIcon width={16} height={16} />I have a site
              </button>
            </div>
            <button type="submit" className="btn btn-primary btn-md" disabled={!ready || !!busy} aria-busy={busy === "brief"} data-testid="home-design-it">
              {busy === "brief" ? (photo ? "Reading your photo…" : "Setting up your house…") : "Design it"}
              {busy !== "brief" && <ArrowRightIcon width={16} height={16} />}
            </button>
          </div>
        </form>
      </div>
      <div className="start-visual">
        <HeroHouse />
        <p className="start-caption" aria-hidden>
          <span className="start-caption-dot" />
          &ldquo;Add a porch over the front door&rdquo;
        </p>
      </div>
    </section>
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
    <div className="style-grid" data-testid="style-row">
      {EXTERIOR_PRESET_IDS.map((id) => (
        <button key={id} type="button" className="home-card style-card" disabled={!!busy} aria-busy={busy === id} onClick={() => void start(id, { preset: id, outside })} data-testid={`home-style-${id}`}>
          <StyleArt id={id} />
          <span className="style-card-body">
            <span className="card-title">{busy === id ? "Setting up…" : EXTERIOR_PRESETS[id].label}</span>
            <span className="card-meta">{EXTERIOR_PRESETS[id].blurb}</span>
          </span>
        </button>
      ))}
    </div>
    </>
  );
}

/** A front view of the house a style makes, in the 3D scene's own colours. */
function StyleArt({ id }: { id: ExteriorPresetId }) {
  const { look } = EXTERIOR_PRESETS[id];
  const wall = look.wallColour && takesWallColour(look.exterior) ? WALL_COLOUR[look.wallColour] : EXTERIOR[look.exterior];
  const roof = ROOF[look.roof];
  const frame = FRAMES[look.frames];
  const door = DOOR_COLOUR[look.doorColour];
  const x = 44;
  const w = 112;
  const eaves = 56;
  const rise = look.roofForm === "flat" ? 0 : Math.min(40, Math.tan((look.roofPitch * Math.PI) / 180) * (w / 2 + 6) * 0.7);
  return (
    <svg viewBox="0 0 200 116" className="style-art" aria-hidden>
      <rect width="200" height="116" fill="#e9eef1" />
      <circle cx="22" cy="80" r="18" fill="#b5c2a8" />
      <circle cx="182" cy="76" r="20" fill="#c4cfb9" />
      <rect y="98" width="200" height="18" fill="#c5d0b1" />
      <polygon points="92,98 108,98 116,116 84,116" fill="#e4e0d6" />
      {look.roofForm === "flat" && <rect x={x - 4} y={eaves - 6} width={w + 8} height="7" fill={roof} />}
      {look.roofForm === "gabled" && <polygon points={`${x - 7},${eaves + 1} 100,${eaves - rise} ${x + w + 7},${eaves + 1}`} fill={roof} />}
      {look.roofForm === "hipped" && <polygon points={`${x - 7},${eaves + 1} ${x + 26},${eaves - rise} ${x + w - 26},${eaves - rise} ${x + w + 7},${eaves + 1}`} fill={roof} />}
      <rect x={x} y={eaves} width={w} height={98 - eaves} fill={wall} />
      {look.exterior === "brick" && (
        <g stroke="#7f4634" strokeWidth="0.6" opacity="0.5">
          {[62, 68, 74, 80, 86, 92].map((y) => (
            <line key={y} x1={x} y1={y} x2={x + w} y2={y} />
          ))}
        </g>
      )}
      {look.exterior === "timber" && (
        <g stroke="#5e4630" strokeWidth="0.8" opacity="0.6">
          {Array.from({ length: 13 }, (_, i) => (
            <line key={i} x1={x + 4 + i * 8.6} y1={eaves} x2={x + 4 + i * 8.6} y2={98} />
          ))}
        </g>
      )}
      <rect x={x + 12} y="66" width="24" height="18" fill="#9cb3bf" stroke={frame} strokeWidth="2.5" />
      <rect x={x + w - 36} y="66" width="24" height="18" fill="#9cb3bf" stroke={frame} strokeWidth="2.5" />
      <rect x="93" y="70" width="14" height="28" fill={door} />
    </svg>
  );
}

/** Home's picture: a dormer bungalow with a timber-clad garage, a porch and a chimney, the kind of change the chat makes. */
function HeroHouse() {
  return (
    <svg className="start-art" viewBox="0 0 800 500" role="img" aria-label="A dormer bungalow with a timber-clad garage wing, a gabled porch and a chimney">
      <rect width="800" height="500" fill="#e9eef1" />
      <rect y="400" width="800" height="100" fill="#d9e0cc" />
      <polygon points="370,500 400,400 444,400 474,500" fill="#e8e3d8" />
      <circle cx="690" cy="300" r="62" fill="#9fb08a" />
      <circle cx="735" cy="335" r="46" fill="#8ea078" />
      <rect x="684" y="340" width="10" height="62" fill="#6b5a45" />
      <rect x="575" y="92" width="26" height="70" fill="#8c8478" />
      <rect x="571" y="88" width="34" height="8" fill="#6f685e" />
      <polygon points="226,272 624,272 596,128 254,128" fill="#3b3f44" />
      {[290, 490].map((left) => (
        <g key={left}>
          <polygon points={`${left},232 ${left + 72},232 ${left + 72},188 ${left + 36},160 ${left},188`} fill="#f3efe6" stroke="#2b2b2b" strokeWidth="1" />
          <polygon points={`${left - 6},190 ${left + 36},154 ${left + 78},190`} fill="none" stroke="#3b3f44" strokeWidth="8" strokeLinejoin="round" />
          <rect x={left + 16} y="196" width="40" height="32" fill="#9cb3bf" stroke="#1c1a17" strokeWidth="4" />
        </g>
      ))}
      <rect x="240" y="270" width="370" height="130" fill="#f3efe6" />
      <rect x="240" y="382" width="370" height="18" fill="#a59d90" />
      {[266, 512].map((left) => (
        <g key={left}>
          <rect x={left} y="300" width="70" height="62" fill="#9cb3bf" stroke="#1c1a17" strokeWidth="5" />
          <line x1={left + 35} y1="300" x2={left + 35} y2="362" stroke="#1c1a17" strokeWidth="3" />
        </g>
      ))}
      <rect x="405" y="326" width="34" height="74" fill="#2f4a5e" />
      <polygon points="378,316 466,316 422,284" fill="#f3efe6" stroke="#3b3f44" strokeWidth="6" strokeLinejoin="round" />
      <rect x="384" y="316" width="7" height="84" fill="#6b5a45" />
      <rect x="453" y="316" width="7" height="84" fill="#6b5a45" />
      <polygon points="60,302 240,302 240,248 112,248" fill="#5b6066" />
      <rect x="70" y="300" width="170" height="100" fill="#9a7653" />
      <g stroke="#7d5f42" strokeWidth="2">
        {[82, 96, 214, 228].map((x) => (
          <line key={x} x1={x} y1="300" x2={x} y2="400" />
        ))}
      </g>
      <rect x="104" y="326" width="102" height="74" fill="#3a3a38" />
      <g stroke="#4c4c49" strokeWidth="2">
        {[344, 362, 380].map((y) => (
          <line key={y} x1="104" y1={y} x2="206" y2={y} />
        ))}
      </g>
      <circle cx="40" cy="340" r="40" fill="#9fb08a" />
    </svg>
  );
}
