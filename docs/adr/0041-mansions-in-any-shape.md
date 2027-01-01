# 0041: Mansions in any shape

Status: accepted

## Context

The mansion planner (ADR 0040) only laid out rectangles. Asked for an L, T or
U, or given an outline someone drew, a mansion went to the older planners,
which gave long thin rooms, bedrooms without a window, or nothing.

## Decision

- **An outline is split into a main block and its wings** (`grandShape.ts`).
  The main block holds the entrance hall, the stairs and the gallery, as in a
  rectangle. Each wing is a hall with rooms along it, two rows crossing its
  end, or one great room. Bits too shallow for a row are added to the room
  beside them. Several ways of splitting are tried and the cheapest kept.
- **Rows can run either way** (`planRows` in `bandPlanner.ts`). A row knows
  which hall it opens off, so a wing is planned with the same rules for widths,
  ensuites and nooks as the main block.
- **Windows count before anything is built.** A room that needs daylight and
  has too little outside wall costs more than any awkward proportion, and rooms
  in a row swap places to avoid it.
- **Slanted walls** are planned in a stepped outline just inside or outside the
  real one, and the rooms are then cut to the real walls. A room that loses too
  much to the slant counts against the plan.
- **A drawn house is as big as it is.** Rooms are added or left out until they
  suit its floor area, and the notes name them. An outline of many arms can need
  more rooms than its area says: when the first try has no clean layout, a
  second puts more guest suites on the ground floor.
- **Houses sized from their rooms** get L, T and U outlines from a small set of
  proportions. "Any shape" offers a mix. If a shape can't be made on the plot,
  a rectangle comes with a note saying so.
- The older planners still run when every mansion layout has a serious fault,
  and the basement is added to what they find as well.

## Consequences

- All floors have the same outline. Single-storey wings on a mansion are not
  generated, though a wall upstairs can still be pulled in by hand.
- A drawn mansion takes two to five seconds to plan, and up to about ten for
  a cross or an H on one floor.
- Very large outlines get very large rooms. Past about 1,500 m² there are no
  more kinds of room to add, so bedrooms grow long.
