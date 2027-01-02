"use client";

import { useEffect, useRef } from "react";
import { roomRegion } from "@/domain/design/analysis";
import { DEFAULT_INTERIOR_STYLE } from "@/domain/design/renderRequest";
import { floorIndex, floorLabel, floorsOf, levelOf } from "@/domain/plan/levels";
import { INTERIOR_STYLE_LABEL, INTERIOR_STYLES, type InteriorStyle } from "@/domain/project/schema";
import { Button, Menu, MenuItem, SegmentedControl, Tabs } from "@/components/ui/controls";
import { ArrowLeftIcon, ChevronDownIcon, FitIcon, SparkleIcon } from "@/components/ui/icons";
import { useAreaText } from "@/components/units";
import { editorStores, useDocumentState, useProjectState, useSessionState } from "../../state/editor";
import { chatFolded, insideOf } from "../../state/stores";
import { RoomPhotoButton } from "../assistant/RoomPhotoButton";
import { PiecePicker } from "../furniture/FurnitureCatalog";
import { FittingsPicker } from "../inspector/FittingsPicker";
import { InspectorCard } from "../inspector/InspectorCard";
import { run, Section } from "../inspector/frame";
import { PaintAndFloor, RoomFurniture, RoomTypeIcon } from "../inspector/RoomInspector";
import { aim, LIGHTING_LABEL } from "../present/actions";
import { enterRoom, insideStore, leaveRoom, pickInside, takePiece, useInside, type InsideTab } from "./inside";
import { StyleSwatch } from "./StyleCard";

const TABS: ReadonlyArray<{ value: InsideTab; label: string }> = [
  { value: "look", label: "Style and colours" },
  { value: "furniture", label: "Furniture" },
];

/** Inside's panel while standing in a room: how it looks and what's in it, or the piece of furniture picked. */
export function RoomDressing() {
  const roomId = useSessionState(insideOf);
  const selection = useSessionState((s) => s.selection);
  const readOnly = useSessionState((s) => s.readOnly);
  const plan = useDocumentState((s) => s.history.present);
  const level = roomId ? levelOf(plan, roomId) : undefined;
  const gone = roomId !== null && !level;
  // A piece let go of or deleted leaves its room picked, so the chat still knows which room is meant.
  const nothing = roomId !== null && !!level && !selection;
  useEffect(() => {
    if (gone) leaveRoom();
    else if (nothing) pickInside(null);
  }, [gone, nothing]);
  if (!roomId || !level || readOnly) return null;
  if (selection?.kind === "furniture") return <InspectorCard roomFocusKey={null} />;
  return <Dressing key={roomId} roomId={roomId} level={level} />;
}

function Dressing({ roomId, level }: { roomId: string; level: NonNullable<ReturnType<typeof levelOf>> }) {
  const room = level.rooms[roomId];
  const tab = useInside((s) => s.tab);
  const part = useInside((s) => s.part);
  const choosing = useInside((s) => s.choosing);
  const areaText = useAreaText();
  const region = roomRegion(level, roomId);
  const folded = useSessionState(chatFolded);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // A click on the walls or the floor brings their colours into view.
    if (part && tab === "look") body.current?.querySelector(`[data-part="${part.of}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [part, tab]);
  return (
    <aside className="inspector-card room-dressing floating" aria-label={`Design ${room.name}`} data-testid="room-dressing">
      <header className="card-header">
        <span className="card-icon">
          <RoomTypeIcon type={room.type} />
        </span>
        <div className="card-title">
          <h2>{room.name}</h2>
          <p className="card-summary">{region ? areaText(region.clearArea, 1) : ""}</p>
        </div>
      </header>
      <div className="panel-tabs-wrap">
        <Tabs label="Room" value={tab} tabs={TABS} onChange={(t) => insideStore.setState({ tab: t, adding: null, choosing: false })} testIdPrefix="inside-tab" />
      </div>
      <div className="card-body" ref={body}>
        {tab === "look" ? (
          <Section>
            <RoomStyle roomId={roomId} />
            <PaintAndFloor roomId={roomId} room={room} />
            <FittingsPicker level={level} roomId={roomId} />
            {!room.locked && <RoomPhotoButton roomName={room.name} />}
          </Section>
        ) : choosing ? (
          <ChoosePiece roomId={roomId} />
        ) : (
          <RoomFurniture level={level} roomId={roomId} onAdd={() => insideStore.setState({ choosing: true })} />
        )}
      </div>
      {folded && (
        <div className="card-footer">
          <Button className="btn-block" onClick={() => editorStores.session.setState({ chatFolded: false })} data-testid="inside-ask">
            <SparkleIcon width={16} height={16} /> Ask the AI designer
          </Button>
        </div>
      )}
    </aside>
  );
}

/** The nine styles to choose from for this room, and the house's own. */
function RoomStyle({ roomId }: { roomId: string }) {
  const houseStyle = useProjectState((s) => s.appearance?.interiorStyle) ?? DEFAULT_INTERIOR_STYLE;
  const own = useDocumentState((s) => levelOf(s.history.present, roomId)?.rooms[roomId].interiorStyle) ?? null;
  const pick = (interiorStyle: InteriorStyle | null) => run({ type: "updateRoom", roomId, changes: { interiorStyle } });
  return (
    <>
      <span className="field-label" id="inside-style">
        Style
      </span>
      <ul className="taste-options" aria-labelledby="inside-style">
        {INTERIOR_STYLES.map((s) => (
          <li key={s}>
            <button type="button" className="taste-option" aria-pressed={s === (own ?? houseStyle)} onClick={() => pick(s)} data-testid={`inside-style-${s}`}>
              <StyleSwatch style={s} />
              {INTERIOR_STYLE_LABEL[s]}
            </button>
          </li>
        ))}
      </ul>
      {own ? (
        <button type="button" className="link-btn" onClick={() => pick(null)} data-testid="inside-style-house">
          Match the rest of the house ({INTERIOR_STYLE_LABEL[houseStyle]})
        </button>
      ) : (
        <p className="field-hint">This room follows the house&rsquo;s style.</p>
      )}
    </>
  );
}

function ChoosePiece({ roomId }: { roomId: string }) {
  const room = useDocumentState((s) => levelOf(s.history.present, roomId)?.rooms[roomId]);
  const houseStyle = useProjectState((s) => s.appearance?.interiorStyle) ?? DEFAULT_INTERIOR_STYLE;
  const adding = useInside((s) => s.adding);
  if (!room) return null;
  return (
    <div className="card-section choose-piece" data-testid="inside-catalog">
      <button type="button" className="link-btn" onClick={() => insideStore.setState({ choosing: false, adding: null })}>
        Back to what&rsquo;s here
      </button>
      <p className="field-hint" role="status">
        {adding ? "Now click in the room to put it down. Esc puts it back." : "Pick a piece, then click where it should go."}
      </p>
      <PiecePicker room={room} style={room.interiorStyle ?? houseStyle} chosen={adding?.kind ?? null} design={(adding as { design?: string } | null)?.design} onChoose={takePiece} />
    </div>
  );
}

/** Over the view from inside a room: out to the whole house, and on to another room. */
export function RoomBar() {
  const roomId = useSessionState(insideOf);
  const plan = useDocumentState((s) => s.history.present);
  const room = roomId ? levelOf(plan, roomId)?.rooms[roomId] : undefined;
  if (!room) return null;
  const floors = floorsOf(plan);
  return (
    <div className="three-bar room-bar floating" role="toolbar" aria-label="Where you are">
      <button type="button" className="btn btn-ghost btn-sm" onClick={leaveRoom} data-testid="leave-room">
        <ArrowLeftIcon width={16} height={16} /> Whole house
      </button>
      <span className="dock-divider" aria-hidden />
      <Menu
        label="Go to another room"
        testId="room-bar-rooms"
        className="room-bar-menu"
        summary={
          <>
            {room.name} <ChevronDownIcon width={16} height={16} />
          </>
        }
      >
        {floors.flatMap((level) => [
          ...(floors.length > 1 ? [<p key={level.id} className="menu-label">{floorLabel(plan, floorIndex(plan, level.id) ?? 0)}</p>] : []),
          ...Object.values(level.rooms).map((r) => (
            <MenuItem key={r.id} onSelect={() => enterRoom(r.id)} aria-current={r.id === roomId || undefined} data-testid="room-bar-room">
              {r.name}
            </MenuItem>
          )),
        ])}
      </Menu>
    </div>
  );
}

const LIGHTS = (["midday", "evening", "night"] as const).map((value) => ({ value, label: LIGHTING_LABEL[value] }));

/** Under the view from inside a room: the light, and back to where the room is seen best. */
export function RoomDock({ roomId }: { roomId: string }) {
  const light = useInside((s) => s.light);
  return (
    <>
      <SegmentedControl label="Light" value={light === "morning" ? "midday" : light} options={LIGHTS} onChange={(light) => insideStore.setState({ light })} testIdPrefix="inside-light" />
      <button type="button" className="btn btn-ghost dock-fit" onClick={() => aim("interior", roomId)} data-testid="three-reset">
        <FitIcon width={18} height={18} /> Reset view
      </button>
    </>
  );
}
