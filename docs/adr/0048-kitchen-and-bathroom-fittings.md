# ADR 0048 — Kitchen and bathroom fittings

- Status: accepted. Implemented 2027-01-02.
- Builds on: [ADR 0038](0038-furniture-designs.md), [ADR 0046](0046-inside-a-room.md)

## Context

Every kitchen had the same flat doors, bar handles, metro tiles, sink and tap, whatever its style, and every bathroom the same bath, toilet and white tiles to the same height. Only the colour of the cupboards and the worktop could be chosen.

## Decisions

- A room has `fittings`: cupboard doors, handles, the metal of taps and handles, wall units, splashback, sink, tap, wall tiles and how high they go. They belong to the room, not to a piece, because a kitchen's units are several pieces that should match. Each is left out until chosen, and then follows the room's style (`interior/fittings.ts`).
- Units are still drawn in code, since they're made to the millimetre to fit the wall. Their small parts (taps, knobs, crockery) are shapes shared between rooms (`fixtures.ts`), and tiles are pictures with a relief, drawn once each (`tileTextures.ts`).
- Baths, showers, toilets, basins, towel rails, bathroom cabinets, washing machines and things for the worktop are designs in the furniture library. Nearly all are modelled in our own code (`scripts/assets/library/bathroom.ts`). Three come from Poly Haven (CC0): a chopping board, an enamel pot and a vintage kettle. Each design's licence and source are in `furnitureLibrary.json`.
- The metal parts of a bath, basin, shower or toilet take the room's metal, so a tap in a black-and-chrome room can't be brass by accident.
- Furnishing a room sets a few different things out along the worktop and hangs towels in the bathroom.
- The AI designer changes fittings with `set_room_fittings`, picks them when it designs a whole room, and reads them off a photograph of a room.

## Consequences

- Plans are at schema version 17. Older plans open unchanged, but their kitchens and bathrooms look different, because they now follow their room's style.
- A basin with no top around it (on a pedestal, on the wall) and the high-level cistern aren't any style's usual design: a plant put on the basin would hang in the air, and the cistern could cover a window. They have to be picked.
- A cabinet's handles in the furniture library don't follow the room's metal unless they're on a basin.
