# ADR 0022 — Home leads with the outside of the house

- Status: accepted. Implemented 2026-12-17.
- Builds on: [ADR 0019](0019-exterior-styles.md) (style presets), [ADR 0021](0021-design-workspace.md) (design workspace)

## Context

Home opened on "Choose your rooms and get five floor plans", which sells the part of the app that isn't different. The product leads with the exterior, and the new workspace already has an Exterior tab with the chat beside it.

## Decisions

- **One box.** Home's hero is a single "Your house in a sentence" box with "Add a photo of a house" and "I have a site". **Design it** makes the house and opens the workspace on the Exterior tab (`/editor?project=…&start=exterior`).
- **The house exists before the chat starts.** `home/startHouse.ts` reads the rooms from the words with the existing brief reader (`/api/design/brief`) when it's set up, else uses the usual three-bed family home, and makes five layouts with the first open, so there's a house to look at at once.
- **The words go to the chat.** What was typed, and the photo, are kept in sessionStorage under the new project's id (`editor/state/startMessage.ts`) and sent as the chat's first message once the editor is open. They're read once, so a reload doesn't resend. Without the assistant, a notice says the description wasn't sent.
- **Photos reach the model.** `AgentRequest` takes an optional `photo` (JPEG, PNG or WebP, base64). The browser shrinks it to 1568 px on the long side as JPEG first. The loop puts it ahead of the plan summary in the turn's opening message; the system prompt asks the model to match what its tools reach (facings, colours, windows, porch, chimney, dormers) and say what it can't (roof, size). Only the turn it's sent with carries it. The chat shows it in the user's bubble. This is the "photo attached to the chat" start; reading a whole house (roof, massing) from a photo is later work.
- **Start from a style.** A card per exterior preset, drawn in the 3D scene's palette, starts a house wearing that look and opens it on the outside.
- **Your houses** sit under the styles once there are any. The other starts (rooms first, draw, size, saved file) and the floor plan templates stay, lower down.

## Consequences

- The sidebar shell and its other pages are unchanged.
- The agent route accepts bodies up to 5 MB, for a plan plus one photo.
