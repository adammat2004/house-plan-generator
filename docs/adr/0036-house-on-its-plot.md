# ADR 0036 — The house on its plot

- Status: accepted. Implemented 2026-12-31.
- Builds on: [ADR 0029](0029-garden-and-balconies.md), [ADR 0033](0033-four-places.md)

## Context

The street was always opposite the garden wall, square in front of the house, with the house in the middle of its plot. People asked to turn the house, and to say where the street, the boundaries and the garden are.

## Decisions

- **The plan never turns; the plot does.** `site.place` keeps how far the house is turned, the garden's side, and the house's distance from the left edge and the street. Rooms, walls, and everything placed on the house or in the garden keep their coordinates. Saved projects without it are drawn as they were.
- **`domain/exterior/plotLay.ts` is the only place that knows the two directions.** In the plot's own directions it is an upright rectangle with the street along its front. The garden, street, hedges, beds and plan markings are laid out there and turned to the plan.
- **Turning the house and moving the street are different.** Turning keeps the plot and north where they are, so the light on the house changes. Moving the street keeps the house and its boundaries, and only the street's edge changes.
- **Paths and drives find the street.** `wayToStreet` goes straight there, or round the house where it's in the way. A driveway the user placed keeps its place and is carried on to the street.
- **One Plot panel, in Outside.** A little map to drag on, and controls that do the same by keyboard. Each change is one step for undo in Outside.
- Moving a boundary makes a made-up plot the site's own, so new layouts are sized to fit it. The gaps to leave shrink to what the house is given, so layouts as big as this one still fit.

## Limits

- Plots are rectangles here. A boundary traced on the map sizes new layouts, but isn't drawn round the house in 3D.
- The front of the house stays its front, whichever way it's turned: new layouts still put the front door there.
- The chat can't turn the house or move the street yet.
