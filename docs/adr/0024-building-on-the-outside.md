# ADR 0024 — Building on the outside: storeys, doors and windows, and drawing on the house

- Status: accepted. Implemented 2026-12-18.
- Builds on: [ADR 0020](0020-exterior-model.md), [ADR 0021](0021-design-workspace.md)

## Context

Exterior let you drag a porch, chimney or dormer onto the house, and set facings and window styles. Anything else meant going back to Plan: adding a storey, putting in a door or window, moving one. And there was no way to say "here" about a spot on the house.

## Decisions

### Storeys from outside

- The Exterior bar has a storeys stepper. **+** dispatches `addLevel` with `lineUp: true`; **−** removes the top floor. Both are one undo step.
- `lineUp` builds the outside of the new floor from the one below, matching walls by their place in the outline ring: a window over each window (same line, width, style and shutters, kept under the ceiling), a standard window no wider than 1.2 m over each door, and the dormers moved up into the new roof.
- Taking the top floor off moves its dormers down onto the matching wall of the floor below, where that wall is as long.

### Doors and windows in 3D

- **Window** and **Door** sit in the add bar beside the porch, chimney and dormer. Dragged over the house, the floor is the one at the pointer's height, and the see-through block is the opening's own size through the wall. Clicked, one goes on the picked wall, else the front wall.
- Every door and window piece (glass, frame, bars, shutters, leaf) carries `openingId`, so a click picks it (glass included) and a drag moves it: along its floor's walls, and for a window up and down too, in 5 cm steps. The block shows where it'll land, red where `updateOpening` would refuse it. One `updateOpening` on drop.
- A dragged door or window snaps to the middle of its wall and to the doors and windows on the same line on the other floors, so they stack.
- A picked door or window shows its inspector (sizes, glazing, shutters, delete) in the Exterior panel.

### Drawing on the house

- **Draw** turns the left drag into a pen: drag a box on an outside wall's face (the floor is the one at the starting height; it's kept on that wall and floor, in 5 cm steps).
- When the drag ends, a menu offers what goes there: a window of exactly that box, a door from the floor as wide as it and as tall as its top (at least 1.9 m), a porch or a chimney as wide as it (ground floor), or a request to the assistant.
- The request goes with `context.marked` (wall id, label, metres along and up). The summary passes it as `workingOn.markedOnWall`, and the `fill_marked_area` tool puts a window, door, porch or chimney in it.

### Framing

The front, back and side views stand back far enough to fit the whole face and roof in the view's width, which is narrow beside the chat and the panel.

## Not done (next)

- Extensions as boxes with handles to move and resize, and per-wing heights and roofs.
- Balconies, garages, canopies, bay windows.
- Landscaping (drives, patios, planting) as things to place.
- Dragging a door or window to another floor; resizing one by its edges in 3D (the inspector does sizes).
