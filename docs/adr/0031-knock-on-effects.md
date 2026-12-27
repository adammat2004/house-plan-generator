# ADR 0031 — What a layout change leads to

- Status: accepted. Implemented 2026-12-27.
- Builds on: [ADR 0028](0028-chat-replans-the-house.md), [ADR 0029](0029-garden-and-balconies.md)

## Context

The chat's layout tools made the literal edit and stopped. Asked for a more open plan, it took out the wall between kitchen and living room and left the units that had stood on it in the middle of the floor. A survey over generated houses found the same behind every tool: 66 of 89 merges, 266 of 372 new doors, 149 of 247 resizes and 38 of 52 added rooms left furniture floating, in a doorway or through a wall. Swapped rooms kept each other's furniture, so the new kitchen had a bed in it.

Furniture never blocks an edit in the editor (it's drawn as a problem instead). That's right for someone dragging a wall, who can see it. It isn't for someone who asked for a result in words.

## Decisions

### One step settles the furniture

- `settle(before, after)` in `domain/furniture/settle.ts` compares the plan before and after a change, and only touches what the change broke. Pieces that stood badly before, other rooms and pinned rooms stay.
- A wall piece with no wall behind it counts as broken, as well as anything `furnitureIssues` reports. So does a piece cut off from its room or one the room's new use has no place for.
- Pieces move to the nearest good place, and what belongs with them follows (fridge with units, bedside tables with bed). If that would lose something, the room is laid out afresh with the same pieces. They keep their ids and colours. The kitchen stays at the end of the room it was at.
- A new or re-used room gets the furniture its use needs, when the house is furnished. Nothing else is added.
- The room planner uses the same step, so "Make open plan" in the inspector does too.

### Every layout tool is wrapped

- `withKnockOns(tool)` in `domain/agent/knockOns.ts` settles the furniture, adds what moved or went to the tool's summary, and returns `leftToPutRight`: rooms the change left with no way in, only reached through a bedroom, without daylight or too narrow, large windows in a new bathroom, no kitchen. Faults that were there before aren't listed. The prompt tells the model to put these right in the same turn or tell the user.
- A change that leaves no space for a room's toilet, only bed or kitchen units is refused with the reason, unless the user asked for the loss (joining a bathroom into a bedroom).
- A new tool that moves walls, doors or uses should be wrapped too. `add_floor` and `replan_house` arrange furniture themselves and aren't.

### Smaller changes that follow

- `merge_rooms` names and types the joined room for both uses ("Kitchen / Living", kitchen and dining).
- `add_door` tries other places along the wall, and both ways of opening, before it displaces anything.
- Balcony doors open outwards, so they take no floor from the bedroom.
- `resize_room` says so when a size would swallow the room next door, where it used to crash.

## Limits

- Editing by hand still leaves furniture where it is, marked as a problem.
- Furniture changes aren't checked for taste, only for walls, clearances and what goes with what. A long narrow room can end up with its fridge across from the units.
- Which tool the model picks, and whether it acts on `leftToPutRight`, depends on the model. The scripted tests can't show that.
