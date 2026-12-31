# ADR 0027 — New floors come with rooms

- Status: accepted. Implemented 2026-12-24. Changed 2026-12-27: the floor below may be altered to make a place for the stairs.
- Builds on: [ADR 0010](0010-floors-and-stairs.md), [ADR 0024](0024-building-on-the-outside.md)

## Context

Adding a floor gave an empty outline: no rooms, no stairs, and in the chat "make it five bedrooms over two floors" ended with an empty floor. `storeyPlanner` couldn't help, because it plans both floors of a house together, and here the rooms below are already the user's own.

## Decisions

### The floor below decides where the stairs go

- Stairs that already come up carry on to the new floor where they can. Otherwise `stairSpots` looks for places against the walls of the floor below, clear of doors, other stairs and pinned rooms, where the room can still be walked through. Halls come first, then living rooms; bedrooms are a last resort. A staircase standing away from the walls costs a lot.
- The floor below may change to make that place. Keeping every wall put the stairs in the living room of nearly every bungalow, because a bungalow's hall is too narrow for them. `stairRecesses` steps a stretch of the hall's wall back into the room beside it (the `recessWall` command) and stands the stairs in the recess, opening onto the hall. The room keeps its least size, a window and a door. A store or utility room beside the hall can go altogether. Doors in the way are hung again further along (`moveDoors`), and every room must still be reached from the hall.
- A house with a hall uses a living room for the stairs only when no recess works. Pinned rooms never change, and outside walls, windows and front doors stay as they are.
- Furniture standing where the stairs go moves to the nearest place in its room (`makeWay`); failing that a big table or sofa becomes a smaller one, or the room is laid out again with the same pieces. What still has nowhere to go is taken out. Each place for the stairs is charged for what the room would lose, so they go where nothing is lost if they can.

### Stairs already in the wrong place can move

- Houses saved with stairs in a living space keep them, so `moveStairsToHall` moves them. The rooms upstairs stay when the new stairs come up clear on the landing as it is; otherwise that floor is laid out again with as many bedrooms, and rooms keep their own names, paint and floors. A pinned room upstairs is never laid out again.
- The floor card offers it only when it's been found to work, checked once for each place the stairs stand. The stairs' own card has it too, and the chat has `move_stairs`.

### The new floor is planned round the stairs

- `landingPlanner` lays a landing from the stairs and puts bands of rooms either side, carrying the landing into the wings of L, T and U shaped houses. The room set follows the floor's size, or the number of bedrooms asked for.
- Each outside wall carries its facing and colour up. Outside windows line up over those below, and rooms left without one get one. Rooms are furnished, and the best few plans are compared with the same house checks as generated layouts (`assessHouseSense`).
- `addFilledFloor` does all this and returns one document, so the plan, the Exterior storeys stepper, the start from a photo or words, and the chat share it, and one Undo takes it back.

### Saying what was made

- The notice and the chat's `add_floor` list the rooms from the finished document, say if fewer bedrooms fit than were asked for, and give the house's new total. They also say where the stairs go up from, which room gave up space for them and its new size, which doors moved, and each piece of furniture that was moved, swapped or taken out.
- If no stairs fit, the floor is added empty and that is said.
- An empty floor is still there on purpose: "Add an empty floor" in House settings, or `empty` in the chat. "Fill with rooms" fills a bare top floor later.

## Not done (next)

- Changing the rooms downstairs to reach a bedroom count (see [ADR 0028](0028-chat-replans-the-house.md) for laying the whole house out again).
- Finding a new place for the washing machine when a utility room gives way to the stairs.
- Filling a floor that already has some walls or rooms.
- Third-floor stairs in a house whose existing stairs can't carry on may start from a bedroom.
