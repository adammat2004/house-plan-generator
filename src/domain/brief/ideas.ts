import type { IdeaIcon } from "../agent/ideas";
import { BRIEF_PRESETS, OPEN_KITCHEN, pickedBedrooms, type RoomPicks } from "./rooms";
import { roomsWithSpace, tasteOf } from "../design/taste";
import { withPicks, type HouseBrief } from "./schema";

/** A change to the list of rooms worth suggesting before there's a plan. */
export interface RoomsIdea {
  id: string;
  icon: IdeaIcon;
  title: string;
  why: string;
  /** The rooms with the idea taken up. */
  next: HouseBrief;
}

/** What the list of rooms could do with, likeliest first, then whole houses to start from. Never something it already has. */
export function roomsIdeas(brief: HouseBrief, picks: RoomPicks): RoomsIdea[] {
  const n = (id: keyof RoomPicks) => picks[id] ?? 0;
  const add = (more: RoomPicks) => withPicks(brief, { ...picks, ...more });
  const beds = pickedBedrooms(picks);
  const out: RoomsIdea[] = [];
  // Not to someone who has said they like separate rooms.
  if (!n("open_plan") && OPEN_KITCHEN.some((id) => n(id)) && tasteOf(brief, undefined).space !== "separate")
    out.push({ id: "open", icon: "sofa", title: "Go open plan", why: "Kitchen, dining and living in one big space", next: roomsWithSpace(brief, picks, "open") });
  if (brief.storeys !== 2 && beds >= 2) out.push({ id: "storeys", icon: "stairs", title: "Spread it over two floors", why: "Bedrooms upstairs, and more garden left over", next: { ...brief, storeys: 2 } });
  if (!n("office")) out.push({ id: "office", icon: "desk", title: "Add a home office", why: "A quiet room to work in", next: add({ office: 1 }) });
  if (n("master_bedroom") && !n("ensuite")) out.push({ id: "ensuite", icon: "bath", title: "Add an ensuite", why: "A bathroom of its own for the master bedroom", next: add({ ensuite: 1 }) });
  if (!n("wc") && beds >= 3) out.push({ id: "wc", icon: "bath", title: "Add a WC for guests", why: "So visitors needn't use the family bathroom", next: add({ wc: 1 }) });
  if (!n("garage") && !n("double_garage")) out.push({ id: "garage", icon: "car", title: "Add a double garage", why: "Room for two cars, built onto the house", next: add({ double_garage: 1 }) });
  if (!n("utility")) out.push({ id: "utility", icon: "storage", title: "Add a utility room", why: "Keeps the washing out of the kitchen", next: add({ utility: 1 }) });
  for (const p of BRIEF_PRESETS) out.push({ id: `preset-${p.id}`, icon: "house", title: `Start from: ${p.label.toLowerCase()}`, why: p.description, next: withPicks(brief, p.picks) });
  // Taking it up has to change something.
  const now = JSON.stringify(withPicks(brief, picks));
  return out.filter((i) => JSON.stringify(i.next) !== now);
}
