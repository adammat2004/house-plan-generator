# 0040: Basements and mansions

Status: accepted

## Context

People want to design a dream home: a mansion with open-plan living, a pool in
the basement, a gym, a cinema. The app stopped at family houses. It had no
floor under the ground, no such rooms or furniture, generated two floors at
most, and its planners took minutes on a long list of rooms and gave the
leftover space to the hall.

## Decision

- **The basement is its own field**, `doc.basement` (schema v14), not a level
  at index 0. `doc.levels` still starts at the ground floor, so everything that
  reads `levels[0]` as "the house" stays right. Code about the inside goes
  through `floorsOf` (bottom up) or `floorsListed` (the way people read a
  house), and finds a floor with `levelById` or `floorIndex` (the basement is
  -1). There is one basement.
- A basement may be larger than the ground floor and run on under the garden.
  It has no windows. `addFilledBasement` lays out what's asked for and brings
  the stairs down from the hall, in the same well as the stairs up where it can.
- **Ten room types** (dressing, pantry, library, playroom, gym, pool, spa,
  cinema, games, wine cellar) with rules, colours, furniture and layouts of
  their own. The brief's picks say how many; with a basement the leisure rooms
  go down there, otherwise on the ground floor.
- **Big briefs have their own planner**, `grandPlanner.ts`. From about 340 m²
  above ground, or three floors, or more than one suite, a house is laid out in
  bands of rooms either side of an entrance hall and gallery, on up to three
  floors, with one flight carried up. Bedrooms come as suites with their
  ensuite and dressing room. Everyday houses are planned as before.
- **In 3D** the basement is built under the ground floor, with the floor and
  the ground open where the stairs go down. To look into it by itself,
  `undergroundView` lifts it to ground level, so the rest of the viewer needn't
  know about negative floors. A pool on the lowest floor is let into the
  ground: a tiled basin with steps and water below the brim. Over other rooms it
  stays a shallow tank.

## Consequences

- Any new loop over `doc.levels` has to decide whether it means the house from
  outside or its rooms. If it means rooms, use `floorsOf`.
- The basement isn't part of the score, light or storey count of a house.
  `assessHouse` reports it apart, and `houseArea` adds it in.
- Grand houses are rectangles. An L, T or U is asked of the older planners, and
  a brief that large usually doesn't fit them.
- There is no lift, curved stair, double-height room, second basement or ceiling
  height per room yet (TODOS.md).
