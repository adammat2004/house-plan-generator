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

- **Front windows.** The rooms decided them, so a two-storey front could be blank upstairs. The reading now counts them floor by floor, and `domain/agent/frontWindows.ts` lays them out evenly, clear of doors and inside walls. They keep clear of a porch over the door where they can. A room whose only window is at the front keeps one. Matching in the chat does this too.
- **Frontage and door position.** The first layout was often deep and narrow, with its door in a corner. The reading now says how wide the front is and where its door is. `home/photoLayouts.ts` asks the planner for shallow and narrow houses as well as its usual ones, tries each plain one turned a quarter turn (`domain/geometry/quarterTurn.ts`), which puts a deep house's hall in the middle of a wide front, and opens on the nearest to the photo. A wing read off the photo is kept on one storey; on two, a plain house with the right front can win.
- **Doors ajar.** Outside doors were drawn partly open, so the room behind showed instead of the door's colour. They're shut when the whole house is shown, and still ajar in the cutaway.
- **Red.** Barn red joined the wall colours: a red timber house came out terracotta. The plan schema goes from 9 to 10 (no-op migration).
- **A front door.** Wide layouts have their door at the end of the hall, on the side. Home adds one on the street side, into the hall or a living space (`domain/agent/frontDoor.ts`).
- **Outline.** When the rooms don't fit the photo's outline, the house is made in another shape and the chat says so, instead of failing to start.
- **Floors.** A photo of three floors makes three. The top one has no rooms yet.
- **Dormers** are one window wide, and faced in light boards on a brick or stone house, as the gable of a porch is. They get narrower, then fewer, to fit a short roof. **Gables** that can't turn are reported, not claimed.
- **Bay windows.** A window can be a bay (`Window.bay`): it stands 0.6 m out from the wall with angled sides, under a small roof, and one over another joins up as a two-storey bay (`rendering/three/bayWindow.ts`). It stays an ordinary window otherwise, so it moves and resizes like one. The reading says where each is, and `domain/agent/bays.ts` widens the window nearest to it.
- **Garages.** A door can be a garage door (`Door.garage`): it lifts, and is never the front door. `domain/agent/garage.ts` builds a garage as an extension on the side the photo has it, as near the street as it can without covering a daylit room's only window, and the garden gets a drive. The assistant can add both (`add_bay_window`, `add_garage`), and the inspector has a switch for each.
- **Clay tiles** came out bright orange; the texture is darker and browner now.
- The API takes at most 16 nullable fields in a schema and the reading has 16, so a new one has to replace one or not be nullable. A test holds the count.
- An accent faces a whole side, so the reading names one only when it covers most of it.

## Not done

- The house's size and plan still come from the rooms. Only floors, outline, how wide the front is and where its door is come from the photo.
- Readings vary a little from run to run, mostly in the count of windows.
- A balcony, stone portico, arched doorway, wraparound veranda and roof windows can't be made yet. The reading names them so the person knows.
- Trim and fascia colours, and shutters in their own colour, aren't modelled. Shutters take the front door's colour.
- Bays are always angled, and only the ones on the front are read. A garage standing apart from the house isn't made.
