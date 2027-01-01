# 0041. Whole house styles

Date: 2027-01-01

## Context

A style was a set of colours and a roof. A neoclassical villa, a ski chalet or
a Japanese house is more than that: it needs a portico, a balcony, deep eaves,
a roof of its own shape.

## Decision

- A style (`EXTERIOR_PRESETS`) is a look and, optionally, `parts`: a ground
  floor facing, window style, bay, porch, balcony, chimneys and dormers.
  `restyleHouse` puts both on a house. Home, the Style panel and the chat all
  use it. A part that doesn't fit is left out, so a style never fails.
- What a style builds has `look-` in its id. The next style takes those off
  and leaves what people added themselves. A re-plan carries the mark over.
  Facing and windows are put back by comparing them with the last style's.
- New roof shapes are a `roofProfile` on a hipped roof (`mansard`, `gablet`),
  not new roof forms, so everything that asks whether a roof is hipped still
  gets the right answer. `eaves` and `trim` sit beside it in the project's
  look. All are optional, so saved projects look as they did and the plan's
  schema version stays the same.
- Trims (quoins, cornice, balustrade, rafter ends) are worked out from the
  finished house model when it is drawn. They are never saved.

## Consequences

- A new style is an entry in `EXTERIOR_PRESETS` and a place in
  `EXTERIOR_PRESET_GROUPS`. Its card picture is drawn from the same entry.
- A roof at odd angles can't take a profile, and falls back to plain hips.
- Shutters are only hung where there is bare wall on both sides of a window.
- Changing a style's `parts` means a house already in it keeps facings and
  windows the old version set.
