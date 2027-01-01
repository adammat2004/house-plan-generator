import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { AgentPhoto } from "@/domain/agent/request";
import { photoReadingSchema, type PhotoReading } from "@/domain/agent/photoMatch";
import { interpreterAvailable, MODEL, type ClaudeClient } from "./designInterpreter";

/**
 * Server-only: reads a photo of a house into the exterior model's terms
 * (see domain/agent/photoMatch.ts), in a fixed schema. Home uses it before
 * the house exists, so the house is made with the photo's floors and opens
 * already wearing its roof, walls and details.
 */

export type HousePhotoResult = { ok: true; reading: PhotoReading; model: string } | { ok: false; status: number; message: string };

const ATTEMPT_MS = 30_000;
const DEADLINE_MS = 40_000;
const setupHint = (hint: string) => (process.env.NODE_ENV === "production" ? "The AI isn't available right now." : hint);

/** Kept byte-for-byte stable so it caches; the photo goes in the user turn. */
export const HOUSE_PHOTO_SYSTEM = `You are the design assistant in a house design app. The user has added a photo of a house whose outside they want theirs to look like. Read the outside of the house into the app's exterior options. The app builds the house itself, so never describe sizes or positions beyond the fields asked for.

How to read it:
- isHouse: false if the photo isn't the outside of a house (an interior, a floor plan, something else). Then fill the rest with your best neutral defaults and say what it shows in summary.
- isRoom: true only if the photo shows the inside of a room, such as a kitchen, living room, bedroom or bathroom.
- storeys: full floors above ground. Rooms in the roof lit only by dormers or roof windows are not a floor, even when the dormers break the eaves; go by most of the house, not a taller end. Null if you can't tell.
- shape: the house's outline from above, as far as you can judge it: rectangle for a plain box (the most common), L, T or U when wings stand out to the front or back. Null if you can't tell. Bay windows, porches and dormers are not wings: a house with bays at both ends is still a rectangle.
- frontage: how wide the front is. narrow: about as wide as it is tall or less, like a town house. medium: a typical detached front. wide: clearly long and low, or five or more windows across, like a ranch house, a long cottage or a wide colonial. For a pair of semi-detached houses judge the pair. Null if you can't tell.
- frontDoorAt: where the front door is along the front, as the viewer sees it: left, centre or right. For a pair with doors side by side in the middle, centre. Null if no door shows.
- roof: the main roof's form (hipped: slopes on all sides; gabled: two slopes with upright triangular ends; flat), its covering (slate: thin grey or dark slates; tile: clay or concrete tiles, usually red, brown or terracotta; shingle: asphalt shingles; zinc: standing-seam metal of any colour; copper: green weathered copper; thatch: straw or reed; living: planted with grass or sedum; membrane: a flat roof's covering), and its pitch in degrees (a typical roof is 30 to 40; a steep farmhouse or Victorian gable 45 to 50; a low Mediterranean or ranch roof 20 to 25). For a gabled roof, gables is "front" when the main gable end faces the camera (the street) and "sides" when the ridge runs across the photo with the gables at the left and right ends.
- walls: the facing over most of the house. Finishes: white_render (smooth render or stucco, in any light colour), dark_render (dark render), brick (natural, unpainted brick), painted_brick, stone (rough or coursed), limestone (smooth pale cut blocks), concrete (bare), metal (standing-seam or corrugated cladding), charred_timber (black boards laid upright), timber (wood cladding left natural or stained brown), weatherboard (wood or board siding in any paint colour, whichever way the boards run; a Scandinavian red house is weatherboard in red, not timber), half_timbered (dark exposed timber framing with painted panels between, as on a Tudor house), plaster_posts (pale plaster between slim dark posts, as on a Japanese house), logs (whole round logs). Colour only for white_render, dark_render, painted_brick, weatherboard, half_timbered and plaster_posts, from: white, cream, butter (pale yellow), sage, sky (pale blue), slate_blue, stone_grey, sand, terracotta, red (deep barn or falu red), charcoal, black. Null for the finish's own colour (white render is white_render with colour null or white).
- upperWalls: only when the upper floor is faced differently from the ground floor (brick below and render above, say). Otherwise null.
- accents: a side, or one floor of a side, faced differently again (a timber-clad gable, a stone front). The app faces that whole side, so name one only when the other facing covers most of it; put a panel by the door or trim in notMatched instead. Sides are as seen by someone standing in front of the house: left and right are the viewer's. Leave empty when there are none.
- frames: the window frame colour (black, white, oak, grey, bronze for dark brown or bronze). frontDoor: white, black, navy, green, red, yellow, oak (any natural wood). Null where you can't see it.
- windows: their usual division: casement (side-hung, one or two panes), sash (vertically sliding, often with bars in the upper and lower halves), picture (large single panes), grid (slim steel-look grids of small panes), panes (floor-to-ceiling glass in tall panes). shutters: true if the windows have shutters.
- frontWindows: how many separate windows the front (the side with the front door, or the side facing the camera) has on the ground floor, and on the floor above. Count a bay or a group sharing one frame as one, and don't count dormers or door glazing. Count the ones hidden behind a tree or car when the pattern makes them plain. Use 0 for a floor the house doesn't have, or when you can't tell.
- bays: one entry for each bay window on the front (a window standing out from the wall, with angled or square sides): where along the front it is, and floors "both" when it runs up through two floors, else "ground". Count its window in frontWindows too. Leave empty when there are none; flat groups of windows are not bays.
- garage: cars: how many cars the garage attached to the house takes (1 for a single door, 2 for a double door or two doors), and the side of the house it is on, as the viewer sees it. 0 when no garage shows, or when it stands apart; side is then left. Don't count its door as the front door, or its windows in frontWindows.
- porch: "door" for a canopy or small porch at the front door, "wide" for a porch or veranda running along much of the front, "portico" for grand columns two storeys tall under a pediment; its roof flat or gabled. Null when there's none.
- chimneys: one entry per chimney stack, with the side it stands on (a chimney on a gable end is on that end's side; one rising through the middle of the roof is "back").
- dormers: windows standing out of the roof slope (not a vent, cupola or roof window): the side, how many (1 to 4), and their own roof (gabled or flat). Null when there are none.
- style: the nearest of contemporary, farmhouse, cottage, craftsman, scandinavian, mediterranean, traditional, coastal, georgian, barn, neoclassical, chateau, southern, victorian, tudor, alpine, log_cabin, japanese, tropical, moroccan, prairie, mid_century.
- notMatched: things that define the look but that these fields can't hold (a balcony, a turret, a wraparound veranda, roof windows, a two-tone roof), as short plain phrases; at most five.
- summary: one or two short, friendly sentences describing the house's outside as you see it. No lists, no markdown.

Pick the nearest option for every field rather than leaving it out; use null only where the photo truly doesn't show it.`;

let shared: Anthropic | null = null;

export async function readHousePhoto(photo: AgentPhoto, client?: ClaudeClient): Promise<HousePhotoResult> {
  if (!client && !interpreterAvailable()) return { ok: false, status: 503, message: setupHint("Reading photos needs ANTHROPIC_API_KEY in .env.local.") };
  const claude = client ?? (shared ??= new Anthropic({ timeout: ATTEMPT_MS, maxRetries: 1 }));
  try {
    const response = await claude.beta.messages.parse(
      {
        model: MODEL,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        // Looking closely matters more than a long think.
        output_config: { effort: "medium", format: betaZodOutputFormat(photoReadingSchema) },
        cache_control: { type: "ephemeral" },
        system: HOUSE_PHOTO_SYSTEM,
        messages: [
          {
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: photo.mediaType, data: photo.data } },
              { type: "text", text: "Read the outside of this house." },
            ],
          },
        ],
      },
      { signal: AbortSignal.timeout(DEADLINE_MS) },
    );
    if (response.stop_reason === "refusal") return { ok: false, status: 422, message: "That photo was declined. Try another one." };
    if (response.stop_reason === "max_tokens" || !response.parsed_output) return { ok: false, status: 502, message: "The AI's answer was incomplete. Try again." };
    return { ok: true, reading: response.parsed_output, model: response.model };
  } catch (error) {
    if (error instanceof Anthropic.APIConnectionTimeoutError || error instanceof Anthropic.APIUserAbortError) return { ok: false, status: 504, message: "Reading the photo took too long. Try a smaller one." };
    if (error instanceof Anthropic.AuthenticationError) return { ok: false, status: 503, message: setupHint("The API key was rejected. Check ANTHROPIC_API_KEY in .env.local.") };
    if (error instanceof Anthropic.PermissionDeniedError) return { ok: false, status: 503, message: "This API key can't use that model." };
    if (error instanceof Anthropic.RateLimitError) return { ok: false, status: 429, message: "The AI is busy (rate limited). Try again in a minute." };
    if (error instanceof Anthropic.BadRequestError) return { ok: false, status: 502, message: `The photo couldn't be read: ${error.message}` };
    if (error instanceof Anthropic.APIError) return { ok: false, status: 502, message: `The AI service had a problem (${error.status ?? "no status"}).` };
    throw error;
  }
}
