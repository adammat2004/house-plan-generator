# ADR 0043 — Extensions of several storeys

- Status: accepted. Implemented 2027-01-01.
- Builds on: [ADR 0025](0025-extensions-and-section-roofs.md), [ADR 0027](0027-new-floors-come-with-rooms.md), [ADR 0031](0031-knock-on-effects.md)

## Context

An extension was one room on the ground floor. Going up over it is what most people extending a house do, for one more bedroom, and it couldn't be drawn.

## Decisions

### One extension, a record on each floor

- Each storey is real walls and a real room on its own floor, as the ground one is (ADR 0025), with a record in that floor's `extensions`. An upper record's `base` names the ground one. Schema v16 adds `base`, optional, so older houses need nothing done to them.
- The storeys share one plan and one roof, which shows over the top one. `validateStoreys` refuses a house where they've come apart.
- The extension commands work on the whole house: `addExtension` and `updateExtension` take `storeys`, and a move, resize or removal does every storey in one undo step. `height` is the top storey's; those under it are as high as their floor.
- It has no more storeys than the house has floors, and can't go up where the floor above is set back from that wall. Both are refused in words that say what to do.

### The room upstairs works with the house

`design/extensionStoreys.ts` (`raiseExtension`) is what the app and the chat use. It tries the ways of joining the new storey to the floor and keeps the one that leaves least wrong by `layoutFaults`:

1. a door from the landing, where the landing reaches;
2. the landing run on along one side of the room between, when that room stays a fair size;
3. a bedroom whose only window is covered moves out into the extension, and its old room is its dressing room;
4. a door from the room behind, as a dressing room off a bedroom.

It furnishes the new room, puts windows back in rooms left dark where there's a wall for one, and says what it changed. Where a bathroom is the only room behind, it says so and suggests sliding the extension along.

### In the picture

- Walls run up past the floor between storeys with no gap, and only the top one is roofed. The handles and height label are the whole extension's.
- A flat-roofed extension raised to the full height of a pitched house takes the house's roof shape, as it would be built. It can be changed back.

## Not done (next)

- Storeys of different depths, a roof terrace over the lower one, and more than one room on a storey.
- Taking a storey off leaves a landing that was run on to it as it is; Undo puts it back.
- Extensions on an extension, and basements under one.
- The chat tools are tested without the real AI only.
