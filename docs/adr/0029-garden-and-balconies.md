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

- `placeGround` decides, for the bar and the chat alike: a patio by the garden doors, a garage beside the house facing the street, a driveway from the street to a garage door that has none, else beside the house. It keeps to the plot when the project has one.

### Editing in 3D

- They use the extension's handles, sizes and buttons, less the ones for height, plus one on the back edge. Edges settle on the house, the street and each other, and a driveway on the middle of a garage door.
- Trees are hidden while one is picked, as with extensions.

### Balconies

- A balcony is an exterior element like a porch, hosted on an upper floor's wall, so it moves, undoes and draws like one. It shares wall space only with other balconies.
- `balconyCommands` adds glass doors with it, in the same undo step: in place of the nearest window, else where there's room.
- It can't stand over a lower part's roof.

## Not done (next)

- Garages of more than one room, and carports.
- Patios that aren't rectangles, garden walls, steps and planting the user places.
- Roof terraces and balconies that go round a corner.
