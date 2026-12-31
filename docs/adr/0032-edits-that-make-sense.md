# ADR 0032 — Edits that make sense

- Status: accepted. Implemented 2026-12-27.
- Builds on: [ADR 0031](0031-knock-on-effects.md)

## Context

After the chat's furniture was put right (ADR 0031), a survey tried about 4,300 chat tool calls and 2,300 hand edits on twelve generated houses, looking for results that a person would call illogical. It found these kinds:

- Reasonable requests refused. A door or window anywhere in the way stopped a wall that moved, so 87 of 254 room resizes worked. `merge_rooms` refused when the wall ran on past another room (72 of 439 worked), and `add_room` when the model guessed the wrong corner (35 of 254).
- Results that make no sense: doors in upstairs outside walls that open onto a drop (42), porches with no door (48), extensions over a room's only window (20), large bathroom windows on new floors, an office still called "Bedroom 2".
- Hand edits that left furniture floating or in a doorway: 79 deleted walls, 112 moved walls, 211 new doors.
- After Undo the chat still told the model its change was in the house.

## Decisions

### Doors and windows give way

- `moveWall`, `moveOutlineEdge` and `resizeFootprint` take `openingsGiveWay`. Openings in the moving wall's path slide along, staying in their own stretch between the same two walls, and narrow if they must (doors to 0.7 m, windows to 0.5 m). Garage doors and bays keep their size. What still can't fit is refused as before.
- It's opt-in. The chat's tools and the editor pass it; the planners don't, so generated houses are unchanged.

### Taking out part of a wall

- `openWall` removes a stretch of an inside wall. `merge_rooms` uses it to join just the two rooms asked for, when their wall also divides others (`domain/agent/sharedWall.ts`).

### Tools choose, or say what would work

- `add_room` no longer needs a corner. It tries each, the size turned round and slightly smaller sizes, and keeps the one that leaves the house with the fewest faults.
- `resize_room` names the nearest size that works. `add_door` refuses an upstairs outside wall and points to `add_balcony`. `add_porch` wants a door on that side unless the user asked for one without. `add_extension` prefers the position that keeps every room lit.
- `set_room_type` renames a room with a generated name and keeps names people chose.

- A door between rooms wider than one leaf (1.05 m) is an opening with no door in it: a door with `open` set, inside walls only. It still connects two rooms, draws no leaf and keeps only a passage clear. Bedrooms and bathrooms can't have one. The real model had asked for a 2.4 m door to connect a kitchen and living room, and got one 2.4 m leaf.
- `resize_room` says which other rooms changed size and which outside doors slid. A basin counts as essential, so a size that costs a bathroom its basin is refused. We looked at moving only the room's own part of a long wall: on 665 resizes in generated houses it never left tidy rooms, because a room behind always reached past the part, so the whole wall still moves.

### Hand edits get the same tidy-up

- The store settles furniture after an edit to the layout, in the same undo step, and a notice says what moved and what the edit left wrong (a room with no door, a porch with no door). This replaces ADR 0031's limit.
- By hand nothing is refused, and joining rooms takes no furniture away. A piece with no good place stays where it is and is marked. Only giving a room a new use swaps its furniture for what that use needs. When one wall divided several rooms, the notice names those that were joined, and furniture that still stands well stays where it is. Kitchen units with no wall long enough go on a shorter one with modules left out. Moving furniture itself never triggers this, so a piece someone drags somewhere odd stays there.
- `changesLayout` lists the commands that count. A new command that moves walls, doors or uses belongs in it.

### The chat knows what was undone

- Each earlier answer sent with a request says whether its change was undone or never applied, and the model is told in brackets at the start of the user's next message.

## Measured on the same calls and edits

| | Before | After |
| --- | --- | --- |
| Room resizes that work | 87 of 254 | 147 of 254 |
| Joining two rooms works | 72 of 439 | 199 of 439 |
| Adding a room works | 35 of 254 | 72 of 254 |
| Upstairs doors onto a drop | 42 | 0 |
| Porches with no door | 48 | 0 |
| Extensions that darken a room | 20 | 2 |
| Deleted walls leaving furniture badly placed | 79 | 12 |
| Moved walls leaving furniture badly placed | 112 of 194 | 82 of 389 |
| New inside doors leaving furniture badly placed | 211 | 52 |

The furniture rows were counted just before the last changes to how joined rooms are settled.

The survey tried every pair of rooms and every room, so many refusals are right: nearly all the joins still refused are of rooms that share no wall. Refused resizes name a size that works where there is one.

## Limits

- Where a room is simply too small for its furniture, a hand edit can still leave a piece in the way, marked as a problem.
- Whether the model acts on what the tools tell it isn't shown by these tests. That needs runs with the real model.
