# ADR 0025 — Extensions with handles, and a roof for each section

- Status: accepted. Implemented 2026-12-22.
- Builds on: [ADR 0020](0020-exterior-model.md), [ADR 0024](0024-building-on-the-outside.md)

## Context

From outside you could add storeys, doors, windows, porches, chimneys and dormers, but the house's own shape could only be changed in Plan, by its walls. And there was one roof for the whole house, so a flat-roofed kitchen extension on a gabled house couldn't be shown.

## Decisions

### An extension is real walls and a real room

- It isn't a box beside the plan. Adding one pushes a piece of the outline out: two side walls and a front, the house wall behind it as an inside wall, and a room of its own. So the plan, areas, drawings, furniture and exports all have it without knowing about extensions.
- `level.extensions[id]` records which walls and room make it up, and its roof. Position and size are read from the walls (`extensionParts`), so nothing can disagree.
- Every change (`updateExtension`) lifts the extension off and puts it back, in one command. Doors, windows and features on the stretch it covers are kept in `covered` and come back when it moves on or is removed.
- It stands on the ground floor, is one storey, and stays at least a wall's thickness from the corners of the house.

### Roofs by section

- An extension has its own form (flat, lean-to, gabled, hipped), pitch and covering.
- The arms of an L, T or U shaped house are found from the outline (`wingsOf`) and use the house's roof unless `level.wingRoofs` gives them their own. It's keyed by the arm's end wall, which survives resizing.
- `roofSections.ts` roofs each floor: the main house over what the sections leave, then each section. A house without either gets the roof it always did.
- Schema v9 adds both, as optional fields.

### Editing in 3D

- A picked extension shows eight handles, its width, depth and height, and a bar to move, copy and remove. Dragging a handle keeps the opposite side still. Dragging its body, or the move button, slides it along its wall and round to others.
- The house itself is redrawn while dragging, from the same preview the plan uses, so what's shown is what's kept. Letting go is one undo step; Escape puts it back. Limits hold during the drag rather than refusing at the end.
- The first click on an extension picks the whole; the next picks the wall or window under the pointer. Trees are hidden while one is picked.
- The panel has the same sizes as numbers and sliders, and the roof and walls. The assistant has `add_extension`, `update_extension`, `remove_extension` and `set_wing_roof`, and photo prompts name each section and its roof.

## Not done (next)

- Extensions of more than one room, and extensions on an extension. (More than one storey: [ADR 0043](0043-extensions-of-several-storeys.md).)
- Resizing the house's own wings by handles.
- Balconies, garages, canopies, bay windows and landscaping.
