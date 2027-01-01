# ADR 0044: Fast 3D for big houses

Status: accepted

## Why

A three-storey mansion on a 200 × 200 m plot took about 7,000 draws a frame outside (more with corner shading on), redrew the sun's shadows for every view, and worked out 31 room lamps for every pixel each evening. It went on doing so while nothing moved.

## Decision

None of this changes the picture.

- **Boxes are joined by material** (`three/batching.ts`). `buildHouse` marks boxes that stay put `userData.still`; `batch` draws them as one mesh a material. The boxes stay in the house group on `PICK_LAYER`, undrawn, so picking, outlines and the exported model work on them as before. Cast rays with the viewer's `rayAt`, or enable that layer. Things that move by themselves (porches, garden things, inside doors, library furniture) are left out.
- **Trees are drawn together** by kind and by 50 m square. Each has an empty group marked `userData.tree`: hide that, then call `syncTrees`.
- **The view rests.** It is drawn when the camera moves or after `redraw()`. `update` calls it; anything else that changes the scene must call it itself.
- **The sun's shadow map** is drawn again only after `redraw()`.
- **Lamps past their reach are skipped** in the shader (`three/lampReach.ts`), and come in lots of eight so that a room more or less doesn't recompile every material.

To move furniture drawn from boxes, call the viewer's `loosen(ids)` first, then `redraw()` as it goes.

## Measured

On the mansion above, without a graphics card: 6,977 draws a frame while turning became 478. Preparing a frame, corner shading on, went from 37 to 12 ms. Still: no draws.

## Not done: these would cost some picture quality

- Thinner grass far away, and lower resolution while the view is moving.
- Leaving out furniture indoors while seen from far outside (about 870,000 of 1.9 million triangles).
