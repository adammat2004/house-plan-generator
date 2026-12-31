# 0038: Many designs of each piece, chosen by style

Status: accepted. Builds on [ADR 0012](0012-furniture-assets.md), whose AI-made pieces stay as the Warm minimal originals.

## Context

The user wants interiors that can really be made modern, cosy and so on, which needs many more pieces. ADR 0012's paid pipeline made one piece per kind for one style; the other five styles borrowed them, and there were no lamps, rugs, mirrors or pictures to place.

## Decision

- **A kind comes in designs.** `domain/furniture/designs.ts` lists about 300, each with its styles and real size. A piece with no `design` shows its room's style's usual one, so changing the style changes the furniture. A picked design stays whatever the style. Three styles are new: Cosy, Mid-century and Classic (`traditional`).
- **Made for free, by a script.** `npm run assets:library` makes every design's model, plan picture and thumbnail into `public/assets/library`. About 70 are scanned models from Poly Haven (CC0). The rest are built from parts in `scripts/assets/library/`, with Poly Haven's CC0 textures. No AI service or key is needed, and nothing is fetched while the app runs. `LIBRARY_ONLY=sofa,rug` makes just those again.
- **Not everything stands on the floor.** Each kind has a mount: floor, rug, wall, top or ceiling. Only floor pieces take up room. A piece on top of another goes along when that one moves and is removed with it; what it rests on is worked out from where it is, not stored. Wall pieces have an `elevation`.
- **Sizes.** A piece following its style keeps the catalog's footprint and the design's own height. Small things, lights and pictures keep their shape and only scale as a whole. A long wardrobe is several side by side. A size no model can take without looking stretched (outside 0.7 to 1.4) is still drawn in code.
- **Colour.** Models made here name their materials' parts, so a colour covers the fabric or the doors exactly. Scanned ones are recoloured by look, as before.
- **Dressing.** Furnish in a style also adds rugs, lamps, pictures and ornaments. The derived ones (`interiorModel.ts`) step aside wherever the user has their own.

## Left out

Kitchen units, islands, worktops, showers and shelving are still drawn in code, because they come in any length. Generated layouts arrive without the dressing; it comes with Furnish in a style.

Plan schema v13 adds the designs, the elevation, the new kinds and the new styles.
