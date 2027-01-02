import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { RoomDesignReply, RoomDesignRequest } from "@/domain/interior/designRequest";
import { roomDesignSchema } from "@/domain/interior/roomDesign";
import { agentAvailable, agentModel } from "./agent";
import type { ClaudeClient } from "./designInterpreter";

/**
 * Server-only: asks Claude to design the inside of one room, in a fixed
 * schema. One call a room: where things go is worked out by the furniture
 * planner, so there's nothing for the model to get wrong and try again.
 */

const ATTEMPT_MS = 40_000;
const DEADLINE_MS = 50_000;
const setupHint = (hint: string) => (process.env.NODE_ENV === "production" ? "The AI isn't available right now." : hint);

/** Kept byte-for-byte stable so it caches; the room and the wishes go in the user turn. */
export const INTERIOR_SYSTEM = `You are an interior designer working through a house one room at a time. For each room you choose its style, wall paint, floor, how its furniture looks, and a few pieces that make it special. The app places everything: never describe positions.

What you get: the room's name, use, size, windows and what it opens onto; "usual", the pieces it will have unless you say otherwise; the designs each kind of piece comes in, as "id: description (styles it suits)"; what the person asked for; and the rooms designed so far.

How to choose:
- What the person asked for comes first. If they named a style, colours or materials, follow them; if they asked for something only for certain rooms, apply it only there. With no wishes, follow the house's style if one is given, otherwise choose one that suits the house and keep to it.
- The house should feel like one place. Keep the same style and floor material through living rooms, halls and bedrooms, and let colour change gently from room to room. Rooms that open onto each other should go together. Bathrooms, ensuites, WCs and utility rooms take tile, stone or vinyl floors, never carpet or wood boards.
- Small or dark rooms take pale paint. A strong colour (forest, clay) suits a room with good light, or a small room meant to feel snug.
- looks: give a design or colour only where it adds something; most pieces follow the style by themselves. Use design ids exactly as listed for that kind.
- fittings: in a kitchen or bathroom, pick the few that make the look (the cupboard doors, splashback or wall tiles, and the metal of the taps), and leave the rest to the style. Keep one metal through the house.
- extras: at most six, chosen for the room's size. Few or none under 8 m2. Don't add what "usual" has enough of. Prefer pieces listed in designs.
- leaveOut: only what gets in the way of what was asked.
- note: one short, friendly sentence on the room's look. Plain words, no ids, no markdown, and nothing about positions.`;

let shared: Anthropic | null = null;

export async function designRoom(request: RoomDesignRequest, client?: ClaudeClient, signal?: AbortSignal): Promise<RoomDesignReply> {
  if (!client && !agentAvailable()) return { ok: false, next: "stop", message: setupHint("Designing with AI needs ANTHROPIC_API_KEY in .env.local.") };
  const claude = client ?? (shared ??= new Anthropic({ timeout: ATTEMPT_MS, maxRetries: 1 }));
  const { wishes, style, room, soFar } = request;
  try {
    const response = await claude.beta.messages.parse(
      {
        model: agentModel(),
        max_tokens: 8000,
        // A refused request is re-run server-side on the model Anthropic recommends for that case.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: "low", format: betaZodOutputFormat(roomDesignSchema) },
        system: [{ type: "text", text: INTERIOR_SYSTEM, cache_control: { type: "ephemeral" } }],
        messages: [
          {
            role: "user",
            content: `The room (JSON):\n${JSON.stringify(room)}\n\nThe house's style: ${style ?? "not chosen"}\n\nRooms designed so far:\n${soFar.length ? soFar.map((s) => `- ${s}`).join("\n") : "none; this one sets the look"}\n\nWhat the person asked for:\n<user_text>\n${wishes.trim() || "(nothing in particular)"}\n</user_text>`,
          },
        ],
      },
      { signal: AbortSignal.any([AbortSignal.timeout(DEADLINE_MS), ...(signal ? [signal] : [])]) },
    );
    if (response.stop_reason === "refusal") return { ok: false, next: "skip", message: "The AI declined this room." };
    if (response.stop_reason === "max_tokens" || !response.parsed_output) return { ok: false, next: "retry", message: "The AI's answer was incomplete." };
    return { ok: true, design: response.parsed_output };
  } catch (error) {
    if (error instanceof Anthropic.APIConnectionTimeoutError || error instanceof Anthropic.APIUserAbortError) return { ok: false, next: "retry", message: "The AI took too long." };
    if (error instanceof Anthropic.AuthenticationError) return { ok: false, next: "stop", message: setupHint("The API key was rejected. Check ANTHROPIC_API_KEY in .env.local.") };
    if (error instanceof Anthropic.PermissionDeniedError || error instanceof Anthropic.NotFoundError) return { ok: false, next: "stop", message: setupHint("This API key can't use the assistant's model. Set ANTHROPIC_AGENT_MODEL to one it can.") };
    if (error instanceof Anthropic.RateLimitError) return { ok: false, next: "retry", message: "The AI is busy." };
    // Out of credit arrives as a bad request, and so would a request every room shares the fault of.
    if (error instanceof Anthropic.BadRequestError) return { ok: false, next: "stop", message: setupHint(`The AI refused the request: ${error.message}`) };
    if (error instanceof Anthropic.APIError) return { ok: false, next: "retry", message: `The AI service had a problem (${error.status ?? "no status"}).` };
    if (error instanceof Error && error.name === "TimeoutError") return { ok: false, next: "retry", message: "The AI took too long." };
    console.error("Designing a room failed", error);
    return { ok: false, next: "retry", message: "The AI's answer couldn't be read." };
  }
}
