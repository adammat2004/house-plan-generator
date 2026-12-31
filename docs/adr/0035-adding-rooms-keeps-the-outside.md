# 0035: Adding rooms keeps the outside

Status: accepted

## Context

"When I asked designer to add rooms it remade the exterior layout of the
house." `replan_house` (ADR 0028) sized the house from its rooms again, as if
it were new, for every house that wasn't drawn by hand. So one more bedroom
changed the outline, the windows and where the doors were, even when the rooms
would have fitted inside the walls already there.

## Decision

- The outside stays unless the request is about it. `replan_house` only plans
  inside the outline the house has, and passes over any layout that would lose
  something on the outside.
- Each new outside wall is matched with the old one in the same place
  (`sameOutside` in `domain/agent/keepOutside.ts`). Windows, doors, finishes,
  porches, chimneys and the rest go back exactly where they were. A window or
  door that a new inside wall runs into slides along or is narrowed; a room
  left without daylight or a way in gets one; the result says how many.
- When the rooms don't fit, nothing changes. The tool answers
  `outside-would-change` with the size the house would need, and the assistant
  asks. Once the person agrees it calls again with `outsideMayChange`.
- A new shape, floor area or number of storeys is a request about the outside,
  so those plan as before.
- For a single extra room the assistant tries the smaller tools first
  (`add_room`, or giving a room a new use).

## Consequences

- Adding rooms makes the others smaller. The planners' minimum sizes decide
  when that stops and the question is asked.
- Two-storey houses are planned tightly, so another bedroom there usually
  leads to the question.
