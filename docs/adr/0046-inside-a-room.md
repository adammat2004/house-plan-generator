# ADR 0046 — Designing a room from inside it

- Status: accepted. Implemented 2027-01-01.
- Builds on: [ADR 0033](0033-four-places.md), [ADR 0038](0038-furniture-designs.md), [ADR 0040](0040-basements-and-mansions.md)

## Context

The 3D view could already stand you in a room, but the way in was a camera setting, and once there you could only look. Clicking a room in 3D picked it. Colours, floors and furniture were changed from the plan, so nobody saw a choice at eye level as they made it.

## Decisions

### Going in

- In Inside's 3D view, hovering a room names it and a click steps in. So do a room in the list, a double click on the plan, and "Step inside" on a picked room.
- Being inside is not a new mode: it is the Interior camera in Inside's own 3D view (`insideOf` in `state/stores.ts`), so Finish and the side-by-side view are unchanged. What the panel has open is held in `workspace/inside.ts`, and none of it is saved.
- It starts in daylight, whatever hour the rest of the 3D view shows, because colours picked at dusk look wrong by day.

### What can be done there

- The panel has Style and colours (with paint and floor) and Furniture (what's here, and the catalogue). They are the same controls and the same commands as on the plan, so each change is one undo step and the plan follows.
- Clicking a wall or the floor opens its choices. Clicking a piece picks it; dragging slides it on the floor by the plan's own rules, so it can't go through a wall. A piece from the catalogue follows the pointer until it's put down.
- Clicking a door goes through it. So do the arrow keys or W A S D. The bar at the top lists the other rooms.
- Esc goes back one step at a time: put down, unpick, then out.

### How it's drawn

`three/insideRoom.ts` works out what's under the pointer, moves the real model as it's dragged and tells the document only when it's let go. The scene is rebuilt once per change, not once per pointer move.

### Steady light (added 2027-01-02)

- While the view moves a room is drawn in quick light; held still, its real light is gathered over about a second. The two differed by more than half a stop, so each pause, click or turn flashed.
- Each finished gathering now measures the difference (`three/meter.ts`) and the moving view is drawn that much dimmer or brighter. Rooms not seen yet start from a usual value.
- A click or a new colour keeps the settled picture until the new light is ready, and changes that have nothing to do with the picture no longer start it again. Dragging still shows at once.
- A resized view is drawn again straight away, as its canvas is blank until then.

## Consequences

- The 3D settings panel starts closed in Inside. View settings still opens it.
- Phones can look around a room but not change it, as elsewhere in the editor.
- Ceiling lights, curtains and things hung at a chosen height still can't be moved up and down.
