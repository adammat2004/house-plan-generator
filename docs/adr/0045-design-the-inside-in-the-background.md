# ADR 0045 — The inside is designed in the background, room by room

- Status: accepted. Implemented 2027-01-01. Not yet run with the real AI.
- Builds on: [ADR 0019](0019-assistant-tool-loop.md), [ADR 0026](0026-photo-to-room.md), [ADR 0038](0038-furniture-designs.md)

## Context

A chat turn has about 50 seconds and 8 calls to the AI. That does a room, not a house. A turn's answer was also thrown away if the house had changed meanwhile, so asking for something and carrying on meant losing it. The user asked for the AI to design the interior in the background, and wondered about a queue.

## Decisions

### The queue is in the browser

`editor/state/interiorJobs.ts` keeps a list of rooms per project and asks for them one request at a time: the living room first, to set the look, then three at once. There is no outside queue service. The plan and everything made from it live only in this browser, so a server-side queue would have nowhere to deliver to, and would add an account, a cost and a copy of people's homes somewhere else.

- The list and each answer are saved in `localStorage` as they come. A reload, or opening the project later, asks only for the rooms it hasn't got. After a day it waits to be told to carry on, because rooms cost money.
- It goes on while the user is anywhere else in the app, another project included. It can't go on with the tab closed.
- A web lock stops two tabs from paying for the same rooms.
- A busy or unreachable AI is tried again twice. What would fail every room (no credit, a rejected key) pauses the job and says why.

**When an outside queue becomes worth it:** once the app is hosted with accounts and projects are saved on a server, and people expect to close the laptop. The route already does one room per stateless request, so a server worker could call the same `designRoom`.

### The AI says what, the app says where

Each request returns a `RoomDesign` (`domain/interior/roomDesign.ts`): style, paint, floor, how pieces look, extras, what to leave out. No positions. `roomDesignCommands` lays it out with the same rules as Furnish in a style, on the plan **as it is when the room goes in**. So a wall moved meanwhile changes where things stand, not whether the design works, and there's no going back and forth with the AI about what fits. Each later room is told what earlier rooms chose, so the house belongs together.

### Nothing of the user's is written over

- A room whose furniture or finishes changed since the start is left alone. The list says so, with "Design it anyway". If it changed before its turn came, no request is made for it.
- Rooms go in between things, not during them: not in a drag or a chat turn, while an option is being previewed, or while a piece in that room is picked.
- After an undo they're held, because a new step would lose the redo. The user can put them in anyway.
- Each room is one undo step, and keeps what was there before, so it can be put back later even after other edits or a reload.
- An ordinary chat answer that only changed the insides of rooms the user hasn't touched is now merged in (`mergeInteriors`) rather than thrown away.

### Two ways in

A button in Inside, and the chat's `design_interior` tool, which only starts the job. Other tools still do particular changes.

## Left out

- Pinned rooms, and garages and stores unless they're named.
- Chat changes to walls or the outside still don't merge with edits made meanwhile.
- Progress isn't shown on Home.
- A photo can't be given for the whole house.
