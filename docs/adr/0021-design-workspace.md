# ADR 0021 — One design workspace: chat beside the house, Plan / Exterior / Interior, versions

- Status: accepted. Implemented 2026-12-17.
- Builds on: [ADR 0019](0019-assistant-tool-loop.md) (assistant tool loop), [ADR 0020](0020-exterior-model.md) (exterior model)

## Context

The editor was a five-step wizard (Map, Requirements, Explore, Refine, Review) with the AI as a floating panel that folded away. The product's direction is "vibe coding for houses": you talk to the AI beside the house and see each change land. Exterior editing is what the app means to stand out on, and it had no place of its own: it lived in the 3D view's settings and in the wall inspector.

## Decisions

### Tabs over steps

- `SessionState.mode` is one of `plan`, `exterior`, `interior`, shown as tabs in the top bar.
- **Plan** keeps the old steps as its own sub-steps, in a strip over the canvas: Plot, Rooms, Layouts, Edit plan, Summary (still `map`, `requirements`, `explore`, `refine`, `review` in code, so `step-*` test ids and `goToStep` are unchanged). How the plan is drawn (2D, 3D, Furnished) sits at the end of that strip.
- **Exterior** and **Interior** work on the open plan, so they always sit on Refine. `openMode` (shell/tools.ts) sets the canvas up: Exterior shows the house in 3D, roof on, from the front; Interior shows the plan furnished. Any change of workspace or design view away from Refine goes back to Plan, so the tab never disagrees with the canvas.

### The chat is docked

`ChatColumn` sits down the left of the workspace on every step and in every tab, and starts open everywhere, Compare included, except room variations and side-by-side 3D: their panels need the width, so there it starts as the rail, one click from open. Once the user opens or folds it, that choice holds everywhere. Changes need an open plan, so a message sent from Plot, Rooms, Layouts, Compare or Summary first opens the plan in focus in Edit plan (`goToStep("refine")`) and is answered there. Before there are layouts to open, the chat says to generate them and its box is off. On Rooms the Create bar drops its Heated and bed/bath facts when the chat leaves it too little room (a container query on `.rooms-step.studio`). Phones keep the floating AI Designer panel. (Updated 2026-12-17; at first the chat was hidden on Plot and Rooms and also folded in Compare.)

- With an AI key it's the assistant (ADR 0019): each turn's changes are applied at once as one undo step, listed under the reply with **Keep** and **Undo**.
- Without one it's the built-in quick chat; its applied options now also offer Keep and Undo.
- The chat's examples and placeholder follow the tab, and a "Talking about" line shows what is picked.
- Each turn now sends `context` (`tab`, and the picked wall, room or opening with its label and compass side). The plan summary passes it to the model as `workingOn`, so "this wall" has a meaning.

### Versions

- A project keeps up to 40 `versions` (`PlanVersion`: plan id, label, time, document), oldest first, saved with the project (optional in the schema, so older files load; a version whose plan is gone, or whose document no longer loads, is dropped rather than failing the project).
- A version saves the whole design: the plan document and the house-wide look (`appearance`: walls, wall colour, roof form, finish and pitch, window frames, front door, styles). Versions saved before this have no `appearance` and restore the plan alone.
- Keep on an AI change saves one, named after the request. **Save version** saves the design as it is; a change to the look alone counts as something new to save.
- Picking a version restores the plan with `replaceDocument` and puts its look back. That is one step for Undo, which takes the look back with the plan (and Redo forward again); a version that differs only in its look is one step for the Exterior panel's Undo look.
- Each version shows three dots for its walls, roof and front door, so versions that differ only in colour tell apart.
- They show along the bottom of the canvas for the open plan.

### Exterior tab

- A docked panel lists the outside of the house: the whole house (the look and its presets), then each outside wall, floor by floor, named from the street (front, back, left and right side, from the ground floor's rear wall) with its porches, chimneys and dormers. Picking a wall shows its facing, colour, windows (style and shutters for every window on it, as one undo step via `dispatchAll`) and elements.
- Over the 3D view: Front, Back, Side, Aerial and Orbit cameras (new `front`, `back`, `side` camera modes), Day or Evening, and 3D, Photos or Drawings.
- "Add to the outside" adds a porch, chimney or dormer to the picked wall, or the best wall for it. Dragging them onto the house is the next step.

## Consequences

- The old floating AI panel stays only for phones; `AiDesignerPanel` still exports the quick chat's message and option cards the column reuses.
- Elevation drawings and photo renders don't yet draw the exterior elements; that's separate work.
