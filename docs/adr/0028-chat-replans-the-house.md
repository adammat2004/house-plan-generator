# 0028: The chat can plan the house again

Status: accepted. ADR 0035 changes what happens to the outside when rooms are added.

## Context

The chat could edit rooms, walls and the outside, but not what the house is.
"Make it five bedrooms over two floors" could only add a floor. The planners
already lay out a whole house from a list of rooms, but starting again from
the brief throws away everything the person has done to the outside.

## Decision

- One tool, `replan_house`, takes the changes to the list of rooms (bedrooms,
  bathrooms, floors, spaces to add or drop) and plans the house again. The
  starting list is read off the house as it stands, not off the brief, since
  rooms may have been added or removed by hand (`domain/agent/houseRooms.ts`).
- Several layouts are compared, and the one that loses least of the outside is
  used. The house's own footprint is tried first, then other shapes.
- What the person chose is carried across by where it is, not by id
  (`domain/agent/carryOver.ts`): the front door, extensions, garages, wall
  finishes, window styles, bays, porches, chimneys, dormers, and each room's
  paint, floor and furniture colours. Whatever has no place in the new house
  is listed in the result as not kept, and the assistant must say so.
  Elements hosted on a wall are carried whatever their kind. Anything a plan
  gains that isn't hosted on a wall needs adding to `carryExterior`.
- The brief changes with the plan, as one step of history. Undo and redo put
  both back.
- When the rooms asked for only make a house much longer than it is wide, or
  none at all, one more room downstairs (a utility room or an office) is
  tried, and the result says it was added and why.
- An open plan with no sofa gets one after planning (`domain/agent/seating.ts`),
  giving up the kitchen island if there's only space for one of them.
- Pinned rooms stop a re-plan, with an answer that says so.
- `add_floor` still means "another floor on top of this house".
- `resize_windows` and `add_window` leave bathrooms, WCs and utility rooms
  with small, high windows unless the person names that room.

## Consequences

- Furniture is laid out afresh, keeping only its colours. Walls moved by hand
  are lost, because the rooms they shaped are gone.
- The size of a traced plot is sent to the server as an area only, never as
  its location.
