# Design system

Simple, calm and warm: a home designer for people in Ireland and the UK, not a CAD tool. Every screen has one obvious next step, and the house plan is the biggest thing on it.

Tokens live in `src/app/tokens.css`. Canvas and 3D colours mirror them in `src/design/tokens.ts`; `tests/design/tokens.test.ts` fails if the two disagree. Use tokens, never raw values: `tests/design/css-tokens.test.ts` fails on a hex or `rgb()` colour, a px font size, a px radius or a raw shadow anywhere outside `tokens.css`. To fade a token, use `color-mix(in srgb, var(--ink) 10%, transparent)`.

## Type

One serif family in two cuts and one sans, loaded with `next/font` in `src/app/layout.tsx`: **DM Serif Display** (`--font-serif`) for titles of 24px and up, **DM Serif Text** (`--font-serif-text`) for the serif at small sizes (room names on the plan, card titles), and **Inter** for everything else. The serifs come in 400 only; Inter in 400, 500 and 600. Numbers that measure anything (areas, lengths, counts in a row) use `font-variant-numeric: tabular-nums`. The plan canvas reads the serif from its token and waits for it to load (`loadPlanSerif()`), since nothing else on the page asks the browser for it.

| Token | Size | Face | Use |
|---|---|---|---|
| `--fs-display-xl` | 56px / 1.02 | DM Serif Display | Home hero only |
| `--fs-display-l` | 40px / 1.08 | DM Serif Display | Page titles (Projects, Templates, Help, Settings) |
| `--fs-display-m` | 32px / 1.1 | DM Serif Display | Step titles (Choose your rooms, Your layouts) |
| `--fs-display-s` | 24px / 1.15 | DM Serif Display | Panel titles (the selected layout or room, the inspector) |
| `--fs-title` | 16px / 1.35 | Inter 600 | Card titles, section headings |
| `--fs-body` | 14px / 1.5 | Inter 400 | Default text and controls |
| `--fs-small` | 13px / 1.45 | Inter 400/500 | Secondary text, small buttons, group labels (600, sentence case) |
| `--fs-caption` | 12px / 1.4 | Inter 500 | Meta, chips, field labels |

Group labels are sentence case. The only tracked capitals are plan annotations (GARDEN, STREET, and UP and DOWN on stairs).

## Colour

| Token | Value | Use |
|---|---|---|
| `--bg` | `#f8f7f3` | Page and top-bar background |
| `--canvas` | `#f2f0ea` | Behind the plan and boards |
| `--surface` / `--surface-2` / `--surface-3` | `#fff` / `#f4f3ef` / `#ecebe5` | Panels and cards / hover and tracks / pressed |
| `--line` / `--line-strong` | `#e6e3db` / `#d4d0c6` | Dividers / control borders |
| `--ink` / `--ink-2` / `--ink-3` | `#1c1a17` / `#57524a` / `#6b665e` | One warm ink for text, walls and the primary button; `--ink-3` passes 4.5:1 on every background, the canvas and pressed surfaces included |
| `--ink-disabled` | `#a8a39a` | Disabled text only |
| `--brand` / `--brand-hover` / `--brand-soft` | `#1c1a17` / `#3a3733` / `#efece6` | Primary buttons and the current step: the ink itself, so the product's one strong colour is the plan's walls |
| `--on-brand` | `#fff` | Text on brand |
| `--handle` | `#2b7bf3` | Handles, edges and measurements on an extension in 3D, where green would be lost against the garden |
| `--accent` / `--accent-ink` / `--accent-soft` / `--accent-line` | `#2f6f5e` / `#245848` / `#e5efeb` / `#c5dcd4` | Links, focus, selection, success, Recommended |
| `--danger` / `--danger-ink` / `--danger-soft` / `--danger-line` | `#b8432f` / `#86301f` / `#f6e3df` / `#e9c4bb` | Destructive actions and errors |
| `--warning` / `--warning-ink` / `--warning-soft` / `--warning-line` | `#9a5a10` / `#6b4a12` / `#fbf5ea` / `#eedcbc` | Things to check, notes that need attention |
| `--media` | `#e7e0d2` | Behind photos and 3D stills while they load |
| `--sky` | `#e9eef1` | The 3D daylight sky, and the 3D pane before it draws |
| `--glass` | 92% white | Labels and controls over pictures |
| `--grid-line` | 5% ink | Hairline grids on pictures |
| `--grid-dot` | `#d6dbcc` | The dots on the plan paper |
| `--scrim` / `--scrim-strong` | 24% / 82% ink | Behind dialogs / behind the photo lightbox |
| `--room-*` | living `#f0dfc4`, kitchen (and kitchen/dining, dining) `#f4dd97`, bedroom `#f2cbbe`, primary bedroom `#ecbbaa`, office `#dad0c5`, bathroom (and ensuite) `#c7dcee`, WC `#d5e4f0`, utility `#d1cfd2`, storage `#e6e0e6`, garage `#d8d6dc`, hall `#eae4d8`, other `#e8e5dd`, paper `#f7f4ec` (no use yet) | Room colours on the schematic plan, read through `roomColour()` (`src/design/roomColours.ts`). Related types share a hue and differ in lightness; families stay apart for colour-blind viewers; nothing is green, which means selection. `tests/design/roomColours.test.ts` checks contrast for ink and ink-2 on every fill and the deuteranopia separation |

## Space, shape, depth

- **Space:** `--space-1` … `--space-10` = 4, 8, 12, 16, 20, 24, 32, 40, 48, 64px. Panels pad 20-24, cards 16-18, list rows 10 vertically.
- **Radii:** `--r-xs` 3 (thin bars, skeleton lines), `--r-sm` 6 (chips, small inputs), `--r-md` 8 (buttons, inputs, rows), `--r-lg` 14 (cards, floating panels), `--r-xl` 20 (hero media, dialogs), `--r-pill`.
- **Shadows:** `--shadow-1` resting cards, `--shadow-2` panels floating over the canvas, `--shadow-3` menus, popovers and dialogs. Always an offset plus a soft blur; never a coloured glow. A selected card may add a ring (`box-shadow: 0 0 0 1px var(--brand)`), which is a border, not depth.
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

- **Button:** primary (ink), secondary, ghost, danger; sizes sm 32, md 40, lg 48. **One primary per screen region.** In the top bar the selected view is the ink, so Export is secondary.
- **IconButton:** 32px, 44px on touch screens (`pointer: coarse`).
- **SegmentedControl** for 2-4 views of the same thing; **Tabs** (underline) for panel sections.
- **CountStepper**, **Select**, **TextField** (always a visible label; a placeholder is never the label), **Toggle**, **Chip**.

## Places and views

- **Four places** in the top bar, keys 1 to 4: **Layout** (the rooms), **Outside** (the house from the road), **Inside** (furniture, floors and colours) and **Finish** (photos, drawings and downloads). They can be visited in any order. The one primary button in the bar goes to the next place and names it ("Next: Outside"); Finish has none, its own Download is the primary.
- **Each thing lives in one place.** Before adding a control, find the place it belongs to and put it only there. The bar keeps the place, Undo and Redo, and Versions. Project actions are in the menu under the project's name.
- **Layout's pages** are a row under the bar, in Layout only: **Plot** (the plot, and which side the garden is), **Rooms** (what the house needs), **Layouts** (side by side) and **Floor plan** (one plan, every part of it editable). In code they are still map, requirements, explore and refine, and Finish is review.
- **Views** belong to their place. Inside has Plan and 3D. Finish has Plan, 3D, Photos and Drawings. Layout and Outside each have one. Shift+1, 2 and 3 switch the plan, furnished and 3D views.
- **Outside** is for adding things to the house:
  - The panel has two tabs. **Add** shows a picture tile for each thing, grouped as On the house, More space and In the garden. **Style** has the look of the whole house.
  - Choosing a tile turns the house to a side that can take it, lights up every wall that can (or the garden) in the accent colour, and says what to do in one line at the top. A click puts it there. "Choose a spot for me" and Cancel (or Escape) are beside the line. If nothing can take it, the line says why and, where one step would fix it, offers that step.
  - What's picked has the panel to itself: its sizes, its finish and Remove, with "Whole house" to go back. Nothing about the rest of the house shows then.
  - The view bar at the foot turns the house and shows the front, back and above.
- **Starting with the outside.** Home's "Just the outside" takes a shape, a size, storeys and a style, and opens Outside. The house still has a real layout, so Layout and Inside work if they're ever wanted.
- **Away from Floor plan and Inside the plan is for looking at:** dragging pans it, and in Finish a click picks a room.
- **Plot** sets the plot: its width along the street and depth back from it (both optional), what to leave free at the front, each side and the back (6, 1 and 11 m to start), and north, on a dial in 15° steps. The plan shows the whole plot with the room left for the house dashed; layouts are sized to fit that room, and a house that doesn't fit is told so in plain words. Once north is set, a compass sits by the house's south-east corner (and in plan images), the panel says which way the garden faces, and the 3D sun keeps to the real compass. The plan itself never turns.
- **Downloads.** Finish's main download is the presentation image: the plan in its garden, cropped to the plot, with the project's name, the plan's size and rooms, the date and a scale bar along the bottom. The plain plan image is the plan as framed, without the garden. Both show the floor on show, its labels, and the compass once north is set. Finish also lists each room's floor finish and the interior style.
- **Comparing plans.** The plan menu (top left in Floor plan) lists the layouts, then your own house, each with the copies made from it underneath. "Compare with another plan" puts two plans side by side at one scale. Zooming either drawing zooms both, rooms that differ are outlined (unless they're different layouts altogether), and the numbers that tell them apart have a tick on the better side. Either side can be swapped for another plan, and "Work on this plan" opens it. Escape goes back.

## Plan drawing

The plan is drawn like a home, not a drawing sheet, and stays exact: everything is drawn from the plan's own geometry in code, never from pictures.

- **Two looks.** The **2D Plan** view is schematic: each room filled with its colour by use (`--room-*`), no finishes and no furniture, on paper with a dot grid; the terrace and the path are dashed and there's no lawn. **Furnished** (and 3D and photos) shows the floor finishes, furniture and garden. Plot draws the furnished look. The plain plan image is always schematic and the presentation image always furnished, whatever the view on screen: each draws its own look off screen (`rendering/konva/exportStage.tsx`).
- **On the schematic plan** a room's name sits on its floor in DM Serif Text, with its size underneath (`3.60 × 6.53 m` for a plain rectangle, else its area), with no pill; a halo in the room's colour keeps them clear of lines. Rooms under 3 m² show the name only. A pinned room has a pin before its name; a room with something to check has a warning dot after it. Hover deepens the colour 6%; a picked room gets a 2.5px accent edge, an accent wash and its grips. The floor below shows as an outline only. A room with no use is paper with a dashed edge inside its walls.
- **Names keep clear** of stairs and door swings (`labelsClear`).
- **Sizes on the outside faces:** a white pill on every outside face (`8.50 m`); exports keep the architect's overall lines and scale bar.
- **Floors show their finish** on the furnished plan: herringbone wood, wood boards, tiles, stone, carpet, concrete or vinyl. A room with no finish set shows the one its use usually has (tiles in a bathroom, wood elsewhere); a room with no use is a plain tint. The same finishes are painted on the 3D floors and in the layout pictures (`rendering/scene/finishes.ts`).
- **Walls** are near-black with a soft shadow at their feet. Doors and windows are real gaps: the floor runs through a doorway, a door is a thin leaf with a quiet swing, wide outside doors slide, and a window is a white frame with its glass and an outside sill.
- **Room names on the furnished plan** sit on a soft white pill with the area underneath. A picked room's pill gets an accent edge.
- **Furniture** is drawn in what it's made of (wood, fabric, linen, white, metal), coloured by the house's interior style, with a small shadow to the south-east and no blur. Coffee tables and beds stand on rugs, which stop at the walls. The style sets woods, fabrics, bedding and rugs only (`rendering/scene/style.ts`); the plan uses light versions so floors and labels still read.
- **The garden** is worked out from the house (`rendering/scene/garden.ts`): faintly mown lawn to the plot's edge, gravel at the foot of the walls, a terrace across the garden doors, a path from the front door to the street, and trees kept clear of the walls and the dimension lines. A site's own plot is hedged; a garden made up round the house has no hedge and fades into the paper over its last 3 m. Without a plot of its own, the plot reaches 9 m past the garden side, 5 m past the street side and 4.5 m past each end. The same garden is drawn on the plan, in 3D and in the layout pictures, and plain plan images leave it out.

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
