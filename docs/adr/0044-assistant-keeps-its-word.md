# 0044: The assistant offers only what works

Status: accepted

## Context

A first trial of the assistant with the real model (1 January 2027) did most
things asked of it, but made five kinds of mistake: a mansion on three floors
nobody asked for, two bedrooms squeezed into a bungalow until one had no space
for a bed, an offer to knock through to a room on the far side of the hall, a
glass wall refused because a garden door stood there, and answers that
didn't match what had changed.

## Decision

Where a tool can know, the tool decides, rather than a line in the prompt.

- **Floors.** `replan_house` refuses a third floor unless
  `threeFloorsAskedFor`. A description of six or more bedrooms that gives no
  number of floors is read as two, with a note saying so.
- **Squeezed rooms.** A layout inside the existing walls is refused with
  `outside-would-change` when two or more rooms that people live in come out
  too small, too narrow or without space for a bed where the house had none
  like that. The message says which, and how big the house would be instead.
  `tightIsFine` is for a user who wants the small rooms anyway. One such room
  is allowed, and named in the result. A bedroom that lost its bed to a door
  or window that stays gets one back where it fits.
- **Joining rooms.** The plan summary lists `sharesWallWith` for each room.
  When a room can't grow or two can't be joined, the message names the rooms
  that can, each tried first.
- **Glass walls.** `add_window` takes `replace`: windows in the way go, and a
  garden door moves to the end of the glass. Front and garage doors never
  move. A refusal says the widest that fits, with and without `replace`.
- **Results say what happened.** A new style says the furniture changed, and a
  porch says whether it is centred on the door.

## Consequences

- Some requests that used to go straight through now come back as a question.
- The summary is slightly longer on every turn.
- Only one door along a glass wall can be moved. With two, it asks for a
  narrower one.
