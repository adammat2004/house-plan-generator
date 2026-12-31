# ADR 0035: A dream home's outside

- Status: accepted. Implemented 2026-12-31.
- Builds on: [ADR 0020](0020-exterior-model.md), [ADR 0029](0029-garden-and-balconies.md), [ADR 0033](0033-four-places.md), [ADR 0034](0034-dusk.md)

## Context

Outside could add a window, door, porch, chimney, dormer, balcony, extension, garage, patio and driveway, each in one form. That is a family house, not a mansion. People should be able to design the home they dream of, and adding things has to stay as simple as it was.

## Decisions

- **The garden is still one list.** `level.grounds` gained pools, hot tubs, garden rooms, pergolas, carports, outdoor kitchens, fire pits, fountains, courts, trees, flower beds, garden walls and gates (schema v13). They share one shape (position, facing, width, depth), so moving, handles, undo, copying, the plan and the chat work for all of them.
- **Types rather than tiles.** Most kinds have a `style` (`GROUND_STYLES`). The usual one is never stored. A new style brings its own size (`GROUND_STYLE_SIZE`), placed as near to where the thing was, and to the house, as fits.
- **What may overlap is by layer** (`GROUND_LAYER`): paving lies under anything, shelters stand over paving and pools, and buildings keep clear of all of it.
- **In the roof.** Solar panels and rooflights are elements on a wall, like dormers, lying in the slope above it. They follow the roof when it changes, and stand on frames on a flat one. The three can't overlap.
- **Porches have a style**: posts, columns, a canopy, or a portico as tall as the house.
- **Windows have a shape**: square, arched or round. Glass walls are windows from the floor up with the `panes` style. Glass doors are doors wider than `GLAZED_DOOR`. Neither is a new kind of opening.
- **Six more styles**, four more wall finishes and three more roof coverings. Thatch only slopes and a living roof only lies flat.
- **The chat has the same reach.** `add_to_garden`, `update_garden_item`, `add_porch`, `add_to_roof`, `add_window` and `set_window_style` take the same lists as the panels, so a new type shows up in both.
- **A made-up plot grows** to hold what's added, and garden walls and gates near its edge set where the edge is (`keepToWalls`). A plot the user gave is kept to.

## Limits

- Extensions are one storey, and a balcony stays on one wall.
- No roof terraces, turrets, mansard or single-slope main roofs.
- The ground is flat: no steps, terraces or slopes.
- Patios are rectangles.
