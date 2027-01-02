# ADR 0047 — Rooms reflect themselves

- Status: accepted. Implemented 2027-01-02.
- Builds on: [ADR 0038](0038-furniture-designs.md), [ADR 0044](0044-fast-3d-for-big-houses.md), [ADR 0046](0046-inside-a-room.md)

## Context

Now that people stand inside their rooms, four things gave them away: lines down the walls where the boxes they're built from meet, mirrors that were blank grey panels, shiny things that showed the sky instead of the room, and light so even that nothing had a shaded side. Every room of a style also had the same picture on its wall.

## Decisions

- Each wall of a room is covered by one unbroken face, 2 mm in front of the pieces it's built from (`wallSkin`). Anything hung on a wall has its back just clear of that.
- A picture is taken from the middle of the room being looked at, and shiny things reflect it, shifted to where they stand (`roomReflections.ts`). This patches three.js's own reflection shader; if three.js changes that code, the patch leaves it alone and a test fails.
- Mirrors are drawn from behind the glass, at most two in a view, and only from inside the room (`mirrors.ts`).
- In the still view, much less of the light is the even kind that comes from nowhere.
- Wall art with no design picked shows one of the pictures that suit its room's style, chosen by the piece's id, so it's always the same one for that piece.

## Consequences

- A mirror in view costs another drawing of the room for each frame while looking round.
- The gilt mirror has its frame and glass in one material, so it stays a pale panel.
- Plans made earlier will show different pictures in rooms that follow their style; a picture someone picked stays.
