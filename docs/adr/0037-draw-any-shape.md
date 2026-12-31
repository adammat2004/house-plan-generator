# ADR 0037: Draw any shape and count the rooms

- Status: accepted. Implemented 2026-12-31.
- Builds on: [ADR 0033](0033-four-places.md)

## Context

A house could only have walls straight across or straight up. A shape drawn by hand opened as an empty outline, and its rooms had to be added one at a time with the wall tool.

## Decisions

- **Outside walls run at any angle.** The outline is still the ring of external walls. `analyzeEnvelope` gives every wall the side it mostly faces, so the street, the garden and the light work as before.
- **One page to draw a house** (`/draw`, `src/home/draw`). Click the corners or start from a shape, say how many of each room, and the rooms fill in as you go. A worker plans them, so drawing never waits. "Build my house" makes a project with a few layouts to choose from. The drawing itself is pure code in `domain/geometry/outlineDrawing.ts`.
- **Nobody is sent to the wall tool.** The empty-project way to start is gone. New project leads to counting rooms, and an empty house in the floor plan has "Fill it with rooms".
- **An angled house is planned on right-angled stand-ins.** `domain/design/fillShape.ts` lays the rooms out on stepped versions of the outline, then draws the walls out to the real one. The planners stay as they were, and right-angled houses are planned as before.
- **A drawn shape always gets filled** (`fill: true`). If the rooms asked for don't fit well, some are left out or spare ones added, and a note says which.
- **Roofs over angled houses** are hipped roofs over the outline's convex parts, the highest winning (`rendering/three/angledRoof.ts`). Flat roofs follow the outline.

## Limits

- No curved walls.
- Inside walls run straight across or straight up, so a room against a slanted wall has a slanted side.
- No gables, extensions or bays on angled walls. A house set to gables gets hips.
- An outline can't cross itself.
- A large or awkward two-storey shape can take several seconds to fill.
