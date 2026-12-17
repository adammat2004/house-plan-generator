# ADR 0020 — The exterior model: wall finishes, window styles and building elements

- Status: accepted. Implemented 2026-12-17.
- Builds on: [ADR 0001](0001-plan-document-and-geometry.md), [ADR 0014](0014-pitched-roofs.md), [ADR 0019](0019-exterior-styles.md)

## Context

Exterior editing is what this app means to stand out on. Until now the outside of a house was one project-wide `Appearance`: a single wall finish, frame colour and roof. There was no way to face one wing in brick and another in timber, to choose sash windows or shutters, or to add a porch, a chimney or a dormer. The assistant could not touch the outside at all.

## Decisions

### Two layers

- **The house's look** stays the project `Appearance` (ADR 0019): the default finish, frames, roof shape and pitch, door colour, and the presets.
- **The exterior model** lives in the plan, on the things it describes, and overrides the look where set:
  - `Wall.finish` and `Wall.finishColour` (outside walls only). A wall that splits copies itself, so both pieces keep the finish.
  - `Window.style` (`casement` (default), `sash`, `picture`, `grid`) and `Window.shutters`.
  - `Level.elements`: porches, chimneys and dormers.

The vocabularies are in `domain/exterior/catalog.ts`, which imports nothing, so the plan and project schemas share them without a cycle.

### Elements are hosted, typed records

Each element is a discriminated union member (`porch`, `chimney`, `dormer`) with a stable id, hosted on an outside wall by `wallId`, `offset` and `width`, the same way doors and windows are. Its position is never stored twice.

- **Floors.** Porches and chimneys stand on the ground floor; dormers go in the roof above the top floor. The command handlers enforce this.
- **Clashes.** A chimney can't cover a door or window. Porches and chimneys can't overlap on a wall, and neither can two dormers.
- **Following edits.** After any wall edit, `followElements` keeps each element where it was in the world. If its own wall is still outside, it stays there, carried across if the wall moved. Otherwise it moves to the outside wall now on the same line that holds its middle, as when a bay splits a wall. It slides to stay on its wall, and is dropped only when no wall there is long enough.
- **Commands.** `setWallFinish` (several walls in one undo step), `addElement`, `updateElement` and `deleteElement`. Window styles go through `updateOpening`.

### Drawing

- **3D** (`rendering/three/exteriorElements.ts`, plain data like the rest of the model):
  - A porch is a deck, two posts, a beam and a flat or gabled roof. The gable is kept under the floor above's windows.
  - A chimney stack clears every bit of roof within 2.3 m of it by 0.6 m. It is brick unless given another facing, with a stone cap and pots.
  - A dormer stands where the roof rises away from the wall, so it appears over an eave. It is skipped on a gable end and on a flat roof. Its cheeks run back until the roof covers them.
- **Windows.** Glazing bars are drawn by style. A casement is split only when wider than 1.5 m. Shutters take the front door's colour.
- **Building model.** Elements are added once the whole roof is known. None are drawn in a cutaway.
- **Plan.** Porches and dormers are drawn dashed, and chimneys solid like the walls.

### Editing

- **Inspector.** An outside wall's inspector sets its facing and colour, can copy them to every wall facing the same side, and adds or edits the porches, chimneys and dormers on it. A window's inspector sets its glazing and shutters.
- **Assistant.** The tools are `set_wall_finish` (by side and/or floor), `set_window_style`, `add_porch` (on the front door by default), `add_chimney`, `add_dormers` and `remove_exterior_element`. The plan summary lists each floor's outside, with element ids.

### Data

`CURRENT_SCHEMA_VERSION` goes from 6 to 7, with a no-op migration. Every new field is optional, so every v6 file is a valid v7 one. The bump makes an older editor refuse a newer file instead of quietly dropping its exterior.

## Building information later (wiring, plumbing)

Nothing for services is built. The model is shaped so they can be added without a redesign:

- Every element has a stable id and a host, which is how services would reference what they run along, through or out of. For example, a socket would be on a wall at an offset and height, and a soil stack would go through a floor.
- Walls already have a thickness. `domain/exterior/buildUp.ts` derives their layers (facing, cavity, insulation, structure, service void, lining) from role, thickness and finish, and the layers add up exactly. Cable and pipe runs would sit in the service layer, and quantities and costs would come from layer areas. If a wall type ever needs to be chosen rather than derived, it becomes an optional `Wall.buildUp`.
- New element kinds join the `elementSchema` union. A service run would be a new kind of record on the level, hosted the same way.

### Elevations and photos (added 2026-12-17)

- **Elevations** (`rendering/drawing/elevations.ts`) carry each wall's own facing, each window's style, glazing bars and shutters, and porches, chimneys and dormers as pieces built by the same `elementGeometry` as 3D, against the same roof. Elements on the side being drawn are painted over the house (a dormer stands in front of its roof slope); the rest go behind it. A wall carries on past the floor slab to the wall above, so storeys don't show a gap. On screen, brick, timber and stone get faint coursing; the PDF hatches them the same way.
- **Photos.** `domain/design/exteriorFacts.ts` turns the model into words-ready facts: the facing over most of the house (by wall length), sides or floors faced otherwise, the windows' main style, shutters, and elements by side (front, rear, left, right as seen from the front). The prompt names only what the camera's angle can see, and dormers only where the roof can hold one. The fields are optional and the photo key only changes once the model is used, so earlier photos stay current.

## Not done

- Elements are edited from the wall inspector. You can't select or drag them on the plan or in 3D.
- A porch's gable meets a single-storey house's eave by running into it. There is no flashing or valley geometry.
