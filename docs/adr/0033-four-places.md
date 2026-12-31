# ADR 0033 — Four places, and adding to the outside by clicking it

- Status: accepted. Implemented 2026-12-30.
- Replaces the tabs and steps of: [ADR 0021](0021-design-workspace.md)
- Builds on: [ADR 0024](0024-building-on-the-outside.md), [ADR 0029](0029-garden-and-balconies.md)

## Context

The app was hard to follow. The top bar held three tabs, five steps inside one of them, three views, versions, an export menu and undo, and the same thing could be reached several ways. Adding a balcony meant finding a button in a long panel, and the app chose the wall.

## Decisions

### Four places

- The top bar has Layout, Outside, Inside and Finish, and one button to the next. The store keeps `mode` and `workspace` as they were; `placeOf` works out the place from them, so saved projects and links still open.
- Plot, Rooms, Layouts and Floor plan are pages of Layout. Photos, drawings and downloads are only in Finish. Versions is a menu.

### Choose, then click

- `workspace/placing.ts` holds the thing being placed and which walls can take it, asking the same rules that add it. The 3D view lights those walls and reports clicks. The panel only starts it.
- A thing that can't go anywhere says why, and offers the step that would fix it, such as adding a storey for a balcony.
- The picked thing's settings replace the panel.

### Just the outside

- Home can start from a shape, a size, storeys and a style. The planners still make rooms, because walls, floors and roofs come from them, but no one has to look at them.

## Limits

- What's added outside belongs to the layout it was added to. Choosing a different layout later doesn't bring it along, and only the Help page says so.
- On phones the outside's look can be changed, but adding things needs a computer, as before.
