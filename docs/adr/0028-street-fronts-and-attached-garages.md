# ADR 0028 — Street fronts, attached garages and room sizes

- Status: accepted. Implemented 2026-12-24.
- Builds on: [ADR 0008](0008-zone-layouts-and-plan-sense.md), [ADR 0013](0013-generation-benchmark-and-picking-ideas.md), [ADR 0025](0025-extensions-and-section-roofs.md)

## Context

The planners lay rooms out from the inside. What faced the street was whatever was left over: over half the benchmark houses had one front window or none, and half had a bathroom or utility room on the front. A garage was planned as one more room, so it came out too small for a car and had no car door. The planners are frozen, so the fix had to work for all of them without rewriting any.

## Decisions

### Fronts are charged for, then dressed

- `frontCost` adds to every planner's layout score for service rooms along the street, so other layouts come first where there's a choice.
- `dressFront` runs on every emitted floor: a window in each room on the street (two in a wide one), all heads at 2.1 m. Other sides keep the planner's windows.
- Plan sense scores the finished front (`streetFront`), so picking between ideas sees it too. This lowers scores a little: it measures something that wasn't counted before.

### Garages are built on, not planned in

- A house sized from its rooms is planned without its garage. The garage is then attached with `addGarageOn`, the step the chat uses, on the side that covers fewest windows, or the side it was placed on.
- "Double garage" is its own pick in the Rooms step, and the description reader says how many cars.
- A house drawn at a fixed size still gets its garage as a room, since there's nowhere to add to. If no layout takes a garage on a side, that's the fallback too.
- When a target area is given, the garage's floor comes off it before the house is planned.

### Sizes

- `sizeCost` charges rooms well over their target, and a master smaller than another bedroom.
- A kitchen and dining room of 27 m² or more is furnished with a sitting area.

## Limits

- Very large targets for few rooms (about 200 m² and up for four bedrooms on two floors) can still give a small master beside oversized bedrooms.
- Only houses with a known garden side have a street side to dress.
