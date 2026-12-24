# ADR 0026 — Building a room from a photo

- Status: accepted. Implemented 2026-12-24.
- Builds on: [ADR 0003](0003-furniture.md), [ADR 0019](0019-assistant-tool-loop.md), [ADR 0023](0023-photo-to-exterior.md)

## Context

A photo of a house already becomes an exterior. People also have photos of kitchens and living rooms they like, and there was no way to get one into the design. The plan could hold a room's paint, floor and style, but furniture took its colours from the style, so navy units or a green sofa couldn't be shown.

## Decisions

### The photo becomes ordinary plan data

- Nothing of the photo is kept in the plan. It becomes the room's use, paint, floor, style, windows and furniture, all of which can be moved, recoloured, deleted and undone like anything else.
- Schema v11 adds optional fields: `colour` and `top` (worktop) on furniture, `floorTone` on rooms, and a `forest` paint. Colours are a fixed list of names, as paint is; the shades are in `interior/furnitureColours.ts`.

### The AI reads, the app lays out

- The model fills in `roomPhotoSchema`: each piece, the wall it stands against, where it is as a fraction of the room, its width and colours. It never gives plan coordinates.
- `buildRoomFromPhoto` lays that out in the room. The photo doesn't say which way it faces, so all four ways round (and mirrored, at a cost) are tried, and the one that keeps most of the photo wins: pieces near where they were, windows on walls that have them, a similar shape.
- Wall pieces go first, biggest first; loose pieces are then placed by their distance in metres from the nearest one, so a seating group stays together in a bigger room.
- Doors, stairs and other pieces are never blocked. What doesn't fit is left out and named in the reply.
- The room's walls and doors stay. Windows are only added, and only on outside walls without one. The room's furniture is replaced. Pinned rooms are refused.

### One tool in the chat

- It's the assistant's `build_room_from_photo`, so a build is one turn: one undo step, with Keep and Undo. `set_room_finishes` and `set_furniture_colour` follow it up in words.
- Photos are added from the chat box, from a room's panel, from the Interior panel, or on Home, where a photo of a room opens the new house on the Interior tab.
- When a room is built, the 3D view opens inside it, because the plan doesn't show the colours.

### Colour in 3D

- Drawn pieces (kitchen units, wardrobes) take the shade directly. Library models have one painted texture, so `recolour.ts` picks out the covered part by its look (wood is orange and strong, fabric pale and grey) and tints it, keeping its light and dark. Copies are shared by model and colour.

## Not done (next)

- The 2D plan and the AI photo renders don't show the new colours.
- Pieces the library doesn't have: corner sofas, bar stools, fireplaces, open shelves, patterned wallpaper. They're named in the reply.
- Resizing the room to the photo's.
