# ADR 0029 — Patios, driveways, detached garages and balconies

- Status: accepted. Implemented 2026-12-24.
- Builds on: [ADR 0020](0020-exterior-model.md), [ADR 0024](0024-building-on-the-outside.md), [ADR 0025](0025-extensions-and-section-roofs.md)

## Context

The garden in 3D was worked out from the house: a terrace by the garden doors, a drive to each garage door. None of it could be changed, a garage could only be built into the house, and the chat refused all four.

## Decisions

### The garden is part of the plan

- `level.grounds[id]`, on the ground floor, holds patios, driveways and detached garages: a middle, a side they face, a width and a depth. They aren't hosted on a wall, so moving a wall leaves them where they are.
- A garage standing apart is not rooms and walls. It has a size, a roof and a facing, and adds nothing to the floor area.
- Garages stand clear of the house, its porches and each other. Paving may run under any of them and is cut to show round them. Building out over a patio is allowed; the house covers it.
- Schema v12 adds `grounds` and `bareGarden`, both optional. Older projects open unchanged.

### The automatic terrace and drive stay until there's something in their place

- A house with no patio of its own is still drawn with a terrace, and a garage door with no driveway with a drive, so houses made before look as they did.
- In the panel's Garden list, picking one makes it the user's own, the same size and place. Removing one is remembered in `bareGarden`, and so is removing the last patio or driveway: otherwise the automatic one would come back.
- Lawn, gravel, hedges, path and trees keep clear of everything placed.

### Where a new one goes

- `placeGround` decides, for the bar and the chat alike: a patio by the garden doors, a garage beside the house facing the street, a driveway from the street to a garage door that has none, else beside the house. It keeps to the plot when the project has one. A garage stands clear of side windows where it can, and says so when it can't.

### Editing in 3D

- They use the extension's handles, sizes and buttons, less the ones for height, plus one on the back edge. Edges settle on the house, the street and each other, and a driveway on the middle of a garage door.
- When one is added, or the view is changed with one picked, the camera steps back and across until every handle is clear of the bars and panels.
- Trees are hidden while one is picked, as with extensions.

### Balconies

- A balcony is an exterior element like a porch, hosted on an upper floor's wall, so it moves, undoes and draws like one. It shares wall space only with other balconies.
- `placeBalcony` puts a new one against one room at the back: a bedroom first, then a living space or landing, and a bathroom only when it's asked for by name or side.
- It gets glass doors in the same undo step, in place of a window where there's one. `balcony.door` remembers the door and that window, so removing the balcony takes the door out and puts the window back, and moving it off its door makes one where it goes. A door that was there already is left alone.
- It can't stand over a lower part's roof.

### When the chat lays the house out again

- `carryGarden` puts each one round the new house on the same side, as far out as it was, once extensions and garages are on. What has no room goes where one usually would, or is named as not kept.
- A detached garage counts when garages are asked for: it's made a double or a single where it stands, or taken away.

## Not done (next)

- Garages of more than one room, and carports.
- Patios that aren't rectangles, garden walls, steps and planting the user places.
- Roof terraces and balconies that go round a corner.
