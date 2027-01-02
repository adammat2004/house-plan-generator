# Design system

Simple and warm: a home designer for people in Ireland and the UK, not a CAD tool. The look is **Dusk**: the house at sunset fills the screen, and the controls are dark panels floating over it. Every screen has one obvious next step, and the house is the biggest thing on it. ADR 0034 says why.

Tokens live in `src/app/tokens.css`. Canvas and 3D colours mirror them in `src/design/tokens.ts`; `tests/design/tokens.test.ts` fails if the two disagree. Use tokens, never raw values: `tests/design/css-tokens.test.ts` fails on a hex or `rgb()` colour, a px font size, a px radius or a raw shadow anywhere outside `tokens.css`. To fade a token, use `color-mix(in srgb, var(--ink) 10%, transparent)`.

## Type

Two faces, loaded with `next/font` in `src/app/layout.tsx`: **Sora** (`--font-display`) for titles, buttons, tabs and room names on the plan, and **Inter** (`--font-sans`) for everything else. Numbers that measure anything (areas, lengths, counts in a row) use `font-variant-numeric: tabular-nums`. The plan canvas reads Sora from its token and waits for it to load (`loadPlanFont()`).

| Token | Size | Face | Use |
|---|---|---|---|
| `--fs-display-xl` | 56px / 1.02 | Sora 600 | Home hero only |
| `--fs-display-l` | 40px / 1.08 | Sora 600 | Page titles (Projects, Templates, Help, Settings) |
| `--fs-display-m` | 32px / 1.1 | Sora 600 | Step titles (Choose your rooms, Your layouts) |
| `--fs-display-s` | 24px / 1.15 | Sora 600 | Panel titles (the selected layout or room, the inspector) |
| `--fs-title` | 16px / 1.35 | Inter 600 | Card titles, section headings |
| `--fs-body` | 14px / 1.5 | Inter 400 | Default text and controls |
| `--fs-small` | 13px / 1.45 | Inter 400/500 | Secondary text, small buttons, group labels (600, sentence case) |
| `--fs-caption` | 12px / 1.4 | Inter 500 | Meta, chips, field labels |

Group labels are sentence case. The only tracked capitals are plan annotations (GARDEN, STREET, and UP and DOWN on stairs).

## Colour

| Token | Value | Use |
|---|---|---|
| `--bg` | `#2b2148` | Page background |
| `--canvas` | `#3a2d57` | Behind the plan and boards |
| `--surface` / `--surface-2` / `--surface-3` | `#1d162f` / `#2a2042` / `#3a2d55` | Panels and cards / hover and tracks / pressed |
| `--line` / `--line-strong` | `#3f3259` / `#5b4a78` | Dividers / control borders and the chosen segment |
| `--ink` / `--ink-2` / `--ink-3` | `#f9f4fb` / `#d2c7dd` / `#b3a5c4` | Text. All three pass 4.5:1 on every background and panel (`tests/design/tokens.test.ts`) |
| `--ink-disabled` | `#7d7092` | Disabled text only |
| `--brand` / `--brand-hover` / `--brand-soft` | `#ffffff` / `#f3e3e8` / `#3a2d55` | The primary button is white, so it stands out from every dark panel |
| `--on-brand` | `#1c1430` | Text on brand and on accent |
| `--accent` / `--accent-ink` / `--accent-soft` / `--accent-line` | `#ffb08c` / `#ffc3a6` / `#4b3049` / `#9a6467` | Apricot: the current place, links, focus, the picked tile, and walls that glow while placing |
| `--handle` | `#4fa3ff` | Handles, edges and measurements on an extension in 3D |
| `--danger` / `--danger-ink` / `--danger-soft` / `--danger-line` | `#ff8f86` / `#ffb9b3` / `#4c2338` / `#8a4152` | Destructive actions and errors |
| `--warning` / `--warning-ink` / `--warning-soft` / `--warning-line` | `#f7c46c` / `#fbdca6` / `#43321f` / `#7b5f35` | Things to check, notes that need attention |
| `--dusk-top` / `--dusk-mid` / `--dusk-low` | `#2b2350` / `#8a4f7d` / `#f0966f` | The evening sky behind Home and Outside (`--dusk` is the gradient) |
| `--paper` | `#f6f1ea` | Under a plan's picture, on cards and in saved images. Plans are always drawn on pale paper there |
| `--plan-ink` / `--plan-ink-2` | `#1c1430` / `#55496b` | Walls, names and sizes on a plan |
| `--plan-accent` | `#c9471a` | What's picked on a plan, where apricot would be lost on pale rooms |
| `--media` | `#4b3b66` | Behind photos and 3D stills while they load |
| `--sky` | `#8a4f7d` | The 3D pane before it draws |
| `--glass` | `rgba(24, 18, 38, 0.88)` | Labels and controls over pictures |
| `--grid-line` / `--paper-line` / `--grid-dot` | `rgba(255, 255, 255, 0.05)` / `rgba(28, 20, 48, 0.05)` / `#54457a` | Hairline grids on the dark canvas / on paper / dots on the canvas |
| `--scrim` / `--scrim-strong` | `rgba(16, 10, 30, 0.56)` / `rgba(12, 8, 24, 0.88)` | Behind dialogs / behind the photo lightbox |
| `--room-*` | living `#f0dfc4`, kitchen (and kitchen/dining, dining) `#f4dd97`, bedroom `#f2cbbe`, primary bedroom `#ecbbaa`, office `#dad0c5`, bathroom (and ensuite) `#c7dcee`, WC `#d5e4f0`, utility `#d1cfd2`, storage `#e6e0e6`, garage `#d8d6dc`, hall `#eae4d8`, other `#e8e5dd`, paper `#f7f4ec` (no use yet) | Room colours on the schematic plan, read through `roomColour()` (`src/design/roomColours.ts`). Related types share a hue and differ in lightness; families stay apart for colour-blind viewers; nothing is a strong orange, which means selection. `tests/design/roomColours.test.ts` checks contrast for plan-ink and plan-ink-2 on every fill and the deuteranopia separation |

## Space, shape, depth

- **Space:** `--space-1` … `--space-10` = 4, 8, 12, 16, 20, 24, 32, 40, 48, 64px. Panels pad 20-24, cards 16-18, list rows 10 vertically.
- **Radii:** `--r-xs` 3 (thin bars, skeleton lines), `--r-sm` 6 (chips, small inputs), `--r-md` 10 (inputs, rows), `--r-lg` 18 (cards, floating panels), `--r-xl` 24 (the bar in Outside, dialogs), `--r-pill` (buttons, the top bar).
- **Shadows:** `--shadow-1` resting cards, `--shadow-2` panels floating over the canvas, `--shadow-3` menus, popovers and dialogs. Always an offset plus a soft blur; never a coloured glow. (The glowing walls in 3D are a flat apricot tint, not a shadow.) A selected card may add a ring (`box-shadow: 0 0 0 1px var(--brand)`), which is a border, not depth.
- **Gutter:** `--gutter` (24px) between the canvas edge and floating panels.
- **Layers:** `--z-chrome` 10 (floating canvas panels, which sit under the top bar's menus), `--z-panel` 20, `--z-popover` 30, `--z-toast` 40, `--z-modal` 50, `--z-tooltip` 60.

## Motion

`--dur-fast` 120ms for hover and press, `--dur-base` 200ms for panels and fades, `--dur-slow` 320ms for the layouts reveal, all with `--ease-out`. Under `prefers-reduced-motion` every duration is zero and loops stop. The layouts reveal is the product's one authored motion moment; nothing else animates for show.

The one exception is the plan's view, and it isn't for show: Fit, F, Shift+F and the zoom buttons glide there over 200ms, so you can see where you've gone. Scrolling, pinching and dragging move it directly, and fits the editor makes for itself are instant.

## On the plan

- **Scroll pans, Ctrl or ⌘ + scroll zooms** (a trackpad pinch too), about the pointer, as in Figma and Miro.
- **The pointer says what it can do:** a resize arrow on walls that drag, a hand on furniture, doors, windows and stairs, a pointer on rooms.
- **What's picked shows its handles:** grips on a room's sides (one wall each), squares on a piece's corners, ends on an inside wall, corners on the outline. Its sizes show on accent pills, and they change as you drag. A dashed accent line shows what a dragged wall lines up with.
- **A small toolbar floats over what's picked** with the next things people do to it; the inspector has the rest.

## Focus and browser surfaces

One focus ring everywhere, fields included: `outline: 2px solid var(--accent); outline-offset: 2px`. Selection uses `--accent-soft`; caret, checkboxes, radios and ranges use `--accent`; scrollbars use `--line-strong`.

## Components (`src/components/ui`)

Home and editor share them. Keep every `data-testid` when replacing markup.

- **Button:** primary (white), secondary, ghost, danger; sizes sm 32, md 40, lg 48. **One primary per screen region.** In the top bar the current place is apricot and Next is the primary.
- **IconButton:** 32px, 44px on touch screens (`pointer: coarse`).
- **SegmentedControl** for 2-4 views of the same thing; **Tabs** (underline) for panel sections.
- **CountStepper**, **Select**, **TextField** (always a visible label; a placeholder is never the label), **Toggle**, **Chip**.

## Places and views

- **Four places** in the top bar, keys 1 to 4: **Layout** (the rooms), **Outside** (the house from the road), **Inside** (furniture, floors and colours) and **Finish** (photos, drawings and downloads). They can be visited in any order. The one primary button in the bar goes to the next place and names it ("Next: Outside"); Finish has none, its own Download is the primary.
- **Each thing lives in one place.** Before adding a control, find the place it belongs to and put it only there. The bar keeps the place, Undo and Redo, and Versions. Project actions are in the menu under the project's name.
- **Layout's pages** are a row under the bar, in Layout only: **Plot** (the plot, and which side the garden is), **Rooms** (what the house needs), **Layouts** (side by side) and **Floor plan** (one plan, every part of it editable). In code they are still map, requirements, explore and refine, and Finish is review.
- **Views** belong to their place. Inside has Plan and 3D. Finish has Plan, 3D, Photos and Drawings. Layout and Outside each have one. Shift+1, 2 and 3 switch the plan, furnished and 3D views.
- **Outside** is for adding things to the house. The house fills the screen and everything else floats:
  - **One bar at the bottom** has a tile for each thing that can be added, in four groups (On the house, More space, Garden, Pool and leisure) so no more than a dozen show at once, the number of storeys, a box to say what you want instead, and Draw, Style and List. It's always there.
  - **Choosing a tile** turns the house to a side that can take it and makes every wall that can (or the garden) glow. The big line at the top left says what to do. A click puts it there. "Choose a spot for me" and Cancel (or Escape) are under the line. If nothing can take it, the line says why and, where one step would fix it, offers that step.
  - **A panel opens at the right** only for what's picked, or for Style or List, and Close puts it away. Nothing about the rest of the house shows in it.
  - **One tile, several types.** A pool is one tile. Whether it's oval or freeform is the Type in its panel, and changing it brings that type's usual size. New kinds of thing go in as types before they get a tile.
  - **The corner stack** shows the front, back and above, undoes and redoes, and switches between dusk and day. What was said in the chat opens from the spark in the bar.
  - On a phone the house can be looked at and restyled, not built on.
- **Inside a room** the view is the room at eye level, in daylight. A bar at the top says which room and leads back or to another; the panel has two tabs, Style and colours, and Furniture. Point at anything and a small label says what a click does. The chat folds away. Esc goes back one step at a time.
- **The chat never opens blank.** Before the first message it has a line for the place you're in and four ideas for this house, each a card with why it suits it; "More ideas" goes on to the next four. Pick a room, a wall or an extension and its ideas come first. Under a reply, "What next?" lists three more, one line each. An idea is shown only if the assistant's own tools could do it to this house. Before there's a plan, the ideas change the list of rooms. In Outside they show when the message box is clicked. In Layout and Inside it first asks what you like, two questions one at a time (how rooms should feel; open plan or separate rooms), each with Skip and never in the way of the ideas; afterwards one line says the answers, with Change. ADR 0035 says how they're found.
- **Home** is the same house at sunset with one box ("Build it") and five ways to start: describe it, use a photo, just the outside, draw your house, or start from the rooms.
- **Draw your house** (`/draw`) is one page: the drawing fills it, with the rooms panel at the side (below, on a phone). Click corners at any angle or start from a shape; every wall shows its length, corners and walls drag, and the dot on a wall bends it. Room counts start at what suits the size, and the plan fills in as they change. Nobody adds rooms by hand: "Build my house" opens a few layouts, and an empty house in Floor plan has "Fill it with rooms". ADR 0037.
- **Starting with the outside.** Home's "Just the outside" takes a shape, a size, storeys and a style, and opens Outside. The house still has a real layout, so Layout and Inside work if they're ever wanted.
- **Away from Floor plan and Inside the plan is for looking at:** dragging pans it, and in Finish a click picks a room.
- **Plot** sets the plot: its width along the street and depth back from it (both optional), what to leave free at the front, each side and the back (6, 1 and 11 m to start), and north, on a dial in 15° steps. The plan shows the whole plot with the room left for the house dashed; layouts are sized to fit that room, and a house that doesn't fit is told so in plain words. Once north is set, a compass sits by the house's south-east corner (and in plan images), the panel says which way the garden faces, and the 3D sun keeps to the real compass. The plan itself never turns.
- **Downloads.** Finish's main download is the presentation image: the plan in its garden, cropped to the plot, with the project's name, the plan's size and rooms, the date and a scale bar along the bottom. The plain plan image is the plan as framed, without the garden. Both show the floor on show, its labels, and the compass once north is set. Finish also lists each room's floor finish and the interior style.
- **Comparing plans.** The plan menu (top left in Floor plan) lists the layouts, then your own house, each with the copies made from it underneath. "Compare with another plan" puts two plans side by side at one scale. Zooming either drawing zooms both, rooms that differ are outlined (unless they're different layouts altogether), and the numbers that tell them apart have a tick on the better side. Either side can be swapped for another plan, and "Work on this plan" opens it. Escape goes back.

## Plan drawing

The plan is drawn like a home, not a drawing sheet, and stays exact: everything is drawn from the plan's own geometry in code, never from pictures.

- **Two looks.** The **2D Plan** view is schematic: each room filled with its colour by use (`--room-*`), no finishes and no furniture, standing on the dark canvas with its dot grid (saved images use paper); the terrace and the path are dashed and there's no lawn. **Furnished** (and 3D and photos) shows the floor finishes, furniture and garden. Plot draws the furnished look. The plain plan image is always schematic and the presentation image always furnished, whatever the view on screen: each draws its own look off screen (`rendering/konva/exportStage.tsx`).
- **On the schematic plan** a room's name sits on its floor in Sora, with its size underneath (`3.60 × 6.53 m` for a plain rectangle, else its area), with no pill; a halo in the room's colour keeps them clear of lines. Rooms under 3 m² show the name only. A pinned room has a pin before its name; a room with something to check has a warning dot after it. Hover deepens the colour 6%; a picked room gets a 2.5px accent edge, an accent wash and its grips. The floor below shows as an outline only. A room with no use is paper with a dashed edge inside its walls.
- **Names keep clear** of stairs and door swings (`labelsClear`).
- **Light outdoors:** the 3D view and the cards' pictures are at dusk; downloads and AI photos are always in daylight.
- **Sizes on the outside faces:** a white pill on every outside face (`8.50 m`); exports keep the architect's overall lines and scale bar.
- **Floors show their finish** on the furnished plan: herringbone wood, wood boards, tiles, stone, carpet, concrete or vinyl. A room with no finish set shows the one its use usually has (tiles in a bathroom, wood elsewhere); a room with no use is a plain tint. The same finishes are painted on the 3D floors and in the layout pictures (`rendering/scene/finishes.ts`).
- **Walls** are near-black with a soft shadow at their feet. Doors and windows are real gaps: the floor runs through a doorway, a door is a thin leaf with a quiet swing, wide outside doors slide, and a window is a white frame with its glass and an outside sill.
- **Room names on the furnished plan** sit on a soft white pill with the area underneath. A picked room's pill gets an accent edge.
- **Furniture designs** are chosen from pictures: the style's own come first, and "Room's style" (the default) follows the room. A picked design stays when the style changes.
- **Furniture** is drawn in what it's made of (wood, fabric, linen, white, metal), coloured by the house's interior style, with a small shadow to the south-east and no blur. Coffee tables and beds stand on rugs, which stop at the walls. The style sets woods, fabrics, bedding and rugs only (`rendering/scene/style.ts`); the plan uses light versions so floors and labels still read.
- **The garden** is worked out from the house (`rendering/scene/garden.ts`): faintly mown lawn to the plot's edge, gravel at the foot of the walls, a terrace across the garden doors, a path from the front door to the street, and trees kept clear of the walls and the dimension lines. A site's own plot is hedged; a garden made up round the house has no hedge and fades into the canvas over its last 3 m. Without a plot of its own, the plot reaches 9 m past the garden side, 5 m past the street side and 4.5 m past each end. The same garden is drawn on the plan, in 3D and in the layout pictures, and plain plan images leave it out.

## Floors

- **Floor switcher.** A SegmentedControl of floor names (Ground, First, Second) in the canvas dock, beside a "+" to add a floor above, disabled at three with the reason in its tooltip. A house of one floor shows only "+ Floor". PageUp and PageDown move between floors, and switching works on phones; adding a floor doesn't.
- **On the plan.** The floor below shows faded under the floor on show, and the outline of the floor above shows dashed. Both are left out of exports.
- **Stairs** are drawn as on an architect's plan.
  - On the floor they leave from, the treads below the cut (about 1.2 m up) are solid, a break line crosses the flight, the rest is dashed, and UP sits just past the foot.
  - On the floor they arrive at, the whole flight shows, with DOWN just past the top.
  - Room names keep off the flight and the floor at each end.
- **Cards and previews** show every floor side by side, ground first, each named under its drawing, with the stairs drawn.

## Copy

Say what happened and what to do, in plain words. Never show vendor names, API keys, environment variables, "paid call" or raw error text to users; setup hints appear only in development. No "coming soon" controls: a control that does nothing doesn't ship. UK spelling, metric units; UK visitors also see square feet beside areas.
