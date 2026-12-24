# ADR 0027 — New floors come with rooms

- Status: accepted. Implemented 2026-12-24.
- Builds on: [ADR 0010](0010-floors-and-stairs.md), [ADR 0024](0024-building-on-the-outside.md)

## Context

Adding a floor gave an empty outline: no rooms, no stairs, and in the chat "make it five bedrooms over two floors" ended with an empty floor. `storeyPlanner` couldn't help, because it plans both floors of a house together, and here the rooms below are already the user's own.

## Decisions

### The floor below decides where the stairs go

- Stairs that already come up carry on to the new floor where they can. Otherwise `stairSpots` looks for places against the walls of the floor below, clear of doors, other stairs and pinned rooms, where the room can still be walked through. Halls come first, then living rooms; bedrooms are a last resort.
- The rooms below keep their shape. Furniture standing where the stairs go moves to the nearest place in its room (`makeWay`); failing that a big table or sofa becomes a smaller one, or the room is laid out again with the same pieces. What still has nowhere to go is taken out. Each place for the stairs is charged for what the room would lose, so they go where nothing is lost if they can.

### The new floor is planned round the stairs

- `landingPlanner` lays a landing from the stairs and puts bands of rooms either side, carrying the landing into the wings of L, T and U shaped houses. The room set follows the floor's size, or the number of bedrooms asked for.
- Each outside wall carries its facing and colour up. Outside windows line up over those below, and rooms left without one get one. Rooms are furnished, and the best few plans are compared with the same house checks as generated layouts (`assessHouseSense`).
- `addFilledFloor` does all this and returns one document, so the plan, the Exterior storeys stepper, the start from a photo or words, and the chat share it, and one Undo takes it back.

### Saying what was made

- The notice and the chat's `add_floor` list the rooms from the finished document, say if fewer bedrooms fit than were asked for, and give the house's new total. They also name each piece of furniture that was moved, swapped or taken out.
- If no stairs fit, the floor is added empty and that is said.
- An empty floor is still there on purpose: "Add an empty floor" in House settings, or `empty` in the chat. "Fill with rooms" fills a bare top floor later.

## Not done (next)

- Changing the rooms downstairs to reach a bedroom count.
- Filling a floor that already has some walls or rooms.
- Third-floor stairs in a house whose existing stairs can't carry on may start from a bedroom.
