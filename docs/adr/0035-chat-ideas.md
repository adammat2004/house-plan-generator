# ADR 0035 — The chat opens with ideas for this house

- Status: accepted. Implemented 2026-12-31.
- Builds on: [ADR 0019](0019-assistant-tool-loop.md), [ADR 0033](0033-four-places.md)

## Context

The design chat opened with one sentence and three fixed examples, the same for every house, and with nothing at all before there was a plan. Some examples couldn't be done to the house on screen ("Swap bedroom 2 and the study" in a house with no study).

## Decisions

- **Ideas are read off the house, by rules.** `domain/agent/ideas.ts` lists what's worth suggesting in each place, likeliest first: a front door with no porch, a dark bedroom, a kitchen beside a living room. They're instant, cost nothing, and can be tested. The model isn't asked for them.
- **Every idea is tried before it's shown.** An idea carries the tool call that would do it. `workingIdeas` runs that call on a copy of the house with the assistant's own tools and drops the idea if it fails, or if laying the house out again would lose something added by hand. So the chat never suggests what it can't do.
- **Trying them happens in a worker** (`editor/state/ideas.worker.ts`). Most take a few milliseconds, but a new floor or another layout can take over a second.
- **Picking one sends its words.** The assistant answers as it would if they'd been typed, with Keep and Undo.
- **Before there's a plan**, the ideas (`domain/brief/ideas.ts`) change the list of rooms directly, with no AI.
- **The tools are listed once**, in `domain/agent/allTools.ts`, for the server and the worker.

## What people like

The chat asks two quick questions where rooms are planned and furnished (Layout and Inside): how rooms should feel, and open plan or separate rooms. One shows at a time, each can be skipped, and ideas show under them meanwhile.

- **Nothing new is stored.** The feel is the house's interior style (`appearance.interiorStyle`), which furniture and photos already follow. The space is a brief preference (`open_plan` or `separate_living_room`), which layouts already follow. `domain/design/taste.ts` reads and writes both. Only "skipped" is kept in the browser.
- **Before there's a plan**, open or separate changes the list of rooms too. With a plan it moves no walls; it shapes ideas and later layouts.
- **Ideas follow it.** `STYLE_LOOKS` gives each style its paint, floor, cabinets, seats and matching outside. A style with no entry gets the general ideas.
- **The assistant is told** (`theyLike` in the plan summary), and records what people say they like with `set_style_preferences`.

## Adding an idea

Add it to the list for its place in `ideas.ts`, with the tool call that does it. `tests/agent/ideas.test.ts` checks that the call is one the tool takes. A new kind of room or a new tool needs its own ideas; nothing finds them by itself.

## Limits

- The assistant reads the words, not the tool call, so it can go about an idea another way.
- Without an AI key the quick chat shows only the few room changes it can make, and nothing for the outside.
