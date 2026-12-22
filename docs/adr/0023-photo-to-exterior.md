# ADR 0023 — A photo of a house becomes its exterior

- Status: accepted. Implemented 2026-12-17.
- Builds on: [ADR 0019](0019-exterior-styles.md) (the house's look), [ADR 0020](0020-exterior-model.md) (the exterior model), [ADR 0022](0022-exterior-first-home.md) (photo on Home)

## Context

ADR 0022 let a photo reach the assistant, which matched what its tools reached (facings, windows, porch, chimney, dormers) and said it couldn't do the roof. The roof and the overall colours are what make a house look like a photo, so the match was partial. This makes "a house like this one" the headline way in.

## Decisions

### One reading, two ways in

`domain/agent/photoMatch.ts` defines `PhotoReading`: everything the exterior can hold, read from a photo. Every field is required and nullable, so it compiles to a strict structured output.

- **Form:** floors, outline (rectangle, L, T, U), style.
- **Roof:** form, covering, pitch, and which way a gabled roof's gables face.
- **Walls:** the main facing and colour, the upper floor's when it differs, and accents (a side, or one floor of a side).
- **Details:** frames, front door, window style and shutters, porch (over the door, or wide like a veranda), chimneys by side, dormers by side and count.
- **Gaps:** `notMatched`, the things the app can't make yet (a bay window, a garage door), in plain words.

Sides are as seen from the street (front, back, left, right), turned into compass sides by `domain/exterior/facing.ts` from the ground floor's rear wall.

`matchPhoto` applies a reading with the domain's own commands. It replaces the house's own wall finishes, porches, chimneys and dormers, so matching twice is the same as once. A part that can't be built is skipped with a reason (dormers on a gable end, an upper floor on a one-storey house) and the rest still applies.

- **Home** reads the photo before the house exists (`/api/design/house-photo`, `server/housePhotoReader.ts`, run alongside the brief reader). The photo's floors and outline go into the brief, so the layouts are made with them. Every layout gets the photo's outside and the project gets its look. The chat opens on a finished turn that shows the photo, a sentence about the house, what was matched and what wasn't. What was typed is then sent to the assistant without the photo. If the photo can't be read (no key, an error, not a house), it goes to the chat as before.
- **In the chat**, the assistant has `match_photo`, whose input is the same reading. The model fills it from an attached photo in one call.

### The assistant can change the whole look

The agent request now carries the project's `appearance`, and the plan summary shows it as `look`. Tools get it in their context and may return a new one. The turn result carries it only when it changed.

- `set_house_look` sets the roof (form, covering, pitch, gables), the overall facing and colour, frames, front door, style or a preset.
- The editor puts the new look on as one `undoLook` step (`replaceLook`). The chat's Undo and Redo take back the plan and the look together. A turn that changes only the look leaves the plan history alone.

### The model holds more of what photos show

- **Gable direction.** `Appearance.gableFacing` is `front` or `sides`. A gabled roof's squarish pieces turn their ridge to match; a piece more than 1.8 times longer than it is wide keeps its ridge along its length, so wings still read as wings. 3D, elevations, the photo prompt and dormer visibility all use it. It's set in the Exterior panel under "Gable ends", or by the assistant.
- **Weatherboard.** Painted horizontal lap siding is a wall finish that takes a colour. It has its own 3D texture, elevation coursing and photo words.
- **Shingle** roofs, for asphalt-shingled houses.
- **More wall colours:** butter, slate blue, black.

The plan schema goes from 7 to 8 (no-op migration) for the new finish and colours, so an older editor refuses a newer file instead of failing on an unknown value.

## Tried on real photos (2026-12-22)

Nine photos of real houses, from a ranch house to a brick colonial, and one interior. The interior was turned down. The roof, walls, frames and door were mostly read right, but the houses still didn't look like their photos, because of what the reading left out:

- **Front windows.** The rooms decided them, so a two-storey front could be blank upstairs. The reading now counts them floor by floor, and `domain/agent/frontWindows.ts` lays them out evenly, clear of doors and inside walls. A room with a front window keeps one. Matching in the chat does this too.
- **Frontage.** The first layout was often deep and narrow. The reading now says narrow, medium or wide; a wide front is planned on a shallow footprint, and the project opens on the layout nearest the photo's proportions.
- **A front door.** Wide layouts have their door at the end of the hall, on the side. Home adds one on the street side, into the hall or a living space (`domain/agent/frontDoor.ts`).
- **Outline.** When the rooms don't fit the photo's outline, the house is made in another shape and the chat says so, instead of failing to start.
- **Floors.** A photo of three floors makes three. The top one has no rooms yet.
- **Dormers** get narrower, then fewer, to fit a short roof. **Gables** that can't turn are reported, not claimed.
- An accent faces a whole side, so the reading names one only when it covers most of it.

## Not done

- The house's size and plan still come from the rooms. Only floors, outline and how wide the front is come from the photo.
- A bay window, garage door, balcony, wraparound veranda and roof windows can't be made yet. The reading names them so the person knows.
- Trim and fascia colours, and shutters in their own colour, aren't modelled. Shutters take the front door's colour.
- There's no red wall colour: a red-painted timber house comes out terracotta.
