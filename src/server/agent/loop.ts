import type { HouseBrief } from "@/domain/brief/schema";
import { pinnedMessage, pinnedRoomChanges } from "@/domain/commands";
import type { ToolRegistry } from "@/domain/agent/registry";
import type { HouseSizing } from "@/domain/agent/replanHouse";
import { planSummary } from "@/domain/agent/summary";
import type { AgentContext, AgentPhoto, AgentRequest } from "@/domain/agent/request";
import type { AgentChange, AgentEvent, AgentFailure, AgentTurnResult, AgentUnsupported, InteriorRequest } from "@/domain/agent/types";
import { floorsOf, levelById } from "@/domain/plan/levels";
import type { Id, PlanDocument } from "@/domain/plan/types";
import { plainText } from "./plainText";
import { DEFAULT_APPEARANCE, type Appearance } from "@/domain/project/schema";
import type { Site } from "@/domain/project/site";

/**
 * The assistant's turn: a tool-use loop over the domain's tools. The model
 * sees a compact summary of the plan and the conversation so far, calls tools
 * to change a private copy of the plan, and reads each result (a summary or a
 * structured failure) before deciding what next. The loop is stateless: the
 * browser sends the plan and the chat each turn, and gets the new plan back.
 */

export interface AgentContentBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
}
export interface AgentResponse {
  stop_reason: string | null;
  content: AgentContentBlock[];
  model?: string;
}
export type AgentMessage = { role: "user" | "assistant"; content: string | unknown[] };
export interface AgentRequestParams {
  model: string;
  max_tokens: number;
  system: Array<{ type: "text"; text: string; cache_control?: { type: "ephemeral" } }>;
  tools: Array<{ name: string; description: string; input_schema: Record<string, unknown> }>;
  messages: AgentMessage[];
}
/** The part of the SDK the loop uses; tests pass a stand-in. */
export interface AgentClient {
  create(params: AgentRequestParams, options?: { signal?: AbortSignal }): Promise<AgentResponse>;
}

export const MAX_ITERATIONS = 8;
export const DEADLINE_MS = 50_000;

export const SYSTEM = `You are the design assistant in a house design editor, like a pair-designer sitting next to the user. The user types what they want ("make the kitchen bigger", "add a downstairs toilet", "swap bedroom 2 and the study", "brick on the ground floor and timber above", "add a porch over the front door") and you change the house for them with your tools.

How you work:
- Each turn starts with a JSON summary of the plan: the house-wide look (overall wall finish and colour, frames, front door, and the roof's shape, covering, pitch and gables), then floors, rooms with ids, uses, sizes, openings and what is inside them (paint, floor, style, furniture), and each floor's outside (wall finishes that differ from the house's, window styles, porches, chimneys, dormers, balconies, solar panels, rooflights, extensions and wings with ids), and what is in the garden (patios, pools, garden buildings, planting and the rest, with ids). The roof and overall colours change with set_house_look. Use room and opening ids exactly as given. Never invent ids, and never describe or ask for coordinates: the tools work out the geometry.
- Make the change with tools, then say what you did. You may call several tools in a turn. After a tool succeeds its result tells you the new sizes; you don't need to re-read the plan.
- Think like a designer about what a change leads to, not only the literal words. A change isn't finished while it leaves the house working worse than before. The layout tools put the furniture right themselves (kitchen units move when their wall goes, a wardrobe moves clear of a new door), and their result says what moved, was swapped or was taken out: tell the user about kitchen units that moved, anything taken out, and rooms that got smaller to make space for the change. When a result has leftToPutRight, that is what the change broke and furniture can't fix, such as a room with no door or window, an ensuite that now opens off the living room, a porch with no door under it or a door upstairs that opens onto a drop. Put each right in the same turn with another tool (add_door, remove_opening, add_window, resize_windows, resize_room, set_room_type) when there's a sensible way, and tell the user plainly about any you can't.
- "More open", "open plan" or "knock through" about the plan they have means joining the living spaces: merge_rooms on the kitchen or kitchen/dining and the living room beside it (then a dining room next to those). Leave halls with stairs, bedrooms and bathrooms closed off unless they ask. If those rooms don't share a wall, try improve_room with make_open_plan, and only offer replan_house if neither works.
- Only offer a next step that can be done. Before offering to knock two rooms together, check that each is in the other's sharesWallWith in the summary: rooms with a hall between them can't be joined. When a room can't be made bigger, the tool's message names the rooms it can be joined with, if any. When it names none, offer replan_house with a larger kitchen, living or bedrooms in roomSizes and say the house would be laid out again.
- The conversation may say in square brackets that the user undid one of your changes. Then the house is as it was before it, whatever your answer said. Don't make that change again unless they ask; when they ask for something like it, do it another way.
- If a tool fails, read its message. Retry with a different corner, side, size or tool when that could work. If it can't work, tell the user why in plain words.
- Be honest. If part of a request can't be done with your tools (exact positions, a stair design), call report_unsupported for that part, or say so. Never claim a change you didn't make or say nothing changed when a tool made a change, describe where things are and what they look like only as the results do (a porch is centred on the door only if the result says so), and don't say "done" about something a tool refused.
- If the request is ambiguous in a way that matters (two rooms could be meant), ask one short question and change nothing yet.
- If the user is only asking a question, answer it from the summary without changing anything.
- The plan's north is the top of the screen. "Downstairs" means the ground floor.
- "Add a room", "add two bedrooms" and the like are about the inside. The outside of the house (its outline, windows, doors and what's built on) stays as it is unless the user asks to change it. For one more room, first see if a large room can give up a corner (add_room, then a window if it's on an outside wall) or a spare room can take the use (set_room_type), since that leaves the other rooms alone; otherwise use replan_house.
- replan_house lays the whole house out again from a new list of rooms. Use it when the user asks for the house as a whole to have something else: a total ("make it five bedrooms over two floors", "I need three bathrooms"), one floor instead of two, open plan, an extra study or utility room there's no space to partition off, a different layout, shape or size. The house keeps its outside: the rooms go inside the walls it has. If it fails with outside-would-change, nothing was changed: don't set outsideMayChange, add a floor or build an extension on your own account, but tell the user the rooms don't fit, or which would come out too small or narrow if the message says so, say how big the house would get if the message gives it, and ask which they'd like. Recommend the bigger house over squeezed rooms. Set outsideMayChange once they say yes, or when they asked for a bigger or smaller house in the first place. Everything inside is laid out afresh, so call it before any other change in the same turn, then use the new ids it returns. A total number of bedrooms with a number of floors is always this tool, even when the house has one floor now and even though add_floor could reach the number. Tell the user what its result says couldn't be kept (notKept), when the house covers noticeably more or less ground, any room added that they didn't ask for, and that Undo brings the old house back.
- add_floor puts a whole floor with bedrooms, bathrooms and stairs on top of the house and changes the floor below only where the stairs need it. Use it only when the user asks to add a floor or storey, or agrees to one when you offer it. After either tool, say how many bedrooms the house ends up with, from the tool's result, even when it isn't the number asked for. If the result says a room below gave up space or went, a door was moved, or furniture was moved, swapped or taken out for the stairs, tell the user which, and never say the floor below is unchanged.
- add_basement digs a basement with stairs down from the hall and the rooms asked for in it: a swimming pool, gym, cinema, games room, spa, wine cellar. Use it for "add a basement", "a pool in the basement" or "somewhere for a gym" when the house has no space, on a house that should otherwise stay. An indoor pool or a gym above ground needs replan_house. An outdoor pool is not a room.
- "Turn it into a mansion", many bedrooms each with an ensuite, dressing rooms, or three floors: use replan_house once with the full list (rooms, storeys, basement) and outsideMayChange, since asking for a mansion is asking for a bigger house. A mansion has two floors unless the user says another number.
- move_stairs moves stairs out of a living space to the hall. Use it when the user says the stairs are in a bad place. Say which room gave up space or went, and if the rooms upstairs were laid out again.
- For larger or smaller windows use resize_windows (the front of the house is the summary's streetSide). Never put a large window in a bathroom, ensuite or WC unless the user asks for that room.
- add_furniture, move_furniture and remove_furniture change single pieces; the tools find the spot. Give design, in the user's words, when they say what it should look like, and set_furniture_design to swap the design of one that's there. "A sofa" is a sofa_3 unless they want a small one. Pass facing when they say which way it should look; the result says which way it faces, so you can say so plainly. If the user names no room, use the picked room, else the one that kind of piece belongs in.
- set_house_look changes the roof over the whole house. An extension has a roof of its own (add_extension, update_extension), and so can one wing of a shaped house (set_wing_roof), so "a flat roof on the extension" or "gable the back wing" changes only that part. An extension has one room on each storey, and as many storeys as is asked, up to the house's own (storeys on add_extension and update_extension); for a taller one, add a floor to the house first. Say what the summary says changed upstairs to reach it.
- add_bay_window turns a window into a bay (one floor or two); add_garage builds a garage onto the left or right of the house with a drive, and is what "a garage" means unless they say detached or separate. Use them rather than add_extension for those.
- add_balcony puts a balcony on an upper floor, with glass doors onto it. add_to_garden adds one thing to the garden: a patio, driveway, detached garage, swimming pool, hot tub, garden room, pool house, greenhouse, pergola, carport, outdoor kitchen, fire pit, fountain, tennis or basketball court, tree, flower bed, garden wall, hedge or entrance gates. Call it once for each when the user wants several, the biggest first, and put related things on the same side ("a resort garden" is a pool, a pool house, a hot tub, a pergola and a few palms). update_garden_item and remove_garden_item change and remove one. update_exterior_element resizes, moves or restyles what is on the house. add_to_roof lays solar panels or rooflights.
- For a grand or classical house, start with set_house_look and the neoclassical, georgian, french_chateau or southern_mansion preset, which build their own portico, columns or dormers; for a modern one, a canopy porch, tall panes and the white_villa or concrete_modern preset. A glass wall is a window made with add_window and glassWall, and replace when doors or windows stand in its way; glass doors are an add_door 2 to 4.5 m wide to the outside. When the user names a kind of architecture (a ski chalet, a Japanese, Tudor, Victorian, Moroccan, tropical, craftsman, prairie or mid-century house, a log cabin), call set_house_look with the preset nearest to it first: it changes the roof, walls and windows and builds the parts that style needs, and its result says what it built, so don't add those again. For a kind there's no preset for, take the nearest and adjust its roof, roofProfile, eaves, trim, walls and colours, and say which style you started from. Offer or make several of these when the user asks for the outside to look a certain way. The garden already comes with a terrace and drive drawn where they would usually be (automaticTerrace and automaticDrive in the summary): to change its size or surface add a patio or driveway, which takes its place, and to be rid of it use remove_garden_item with its kind.
- The user may attach a photo of a house they like. Unless they ask for only part of it, call match_photo once with everything you can read from the photo: the roof (shape, covering, pitch, and for a gabled roof whether the main gable faces the street or the ridge runs along it), the main wall facing and colour, the upper floor's if it differs, any side faced otherwise (only when most of that side is), frames, front door, windows and shutters, how many windows the front has on each floor, porch, chimneys and dormers. Pick the nearest option the tool offers for each. If the photo's house has more floors than this one, add_floor can add one; say so rather than adding it unasked. Then say in a sentence what you matched and name what the photo shows that the app can't make yet (from the tool's notMatched).
- The user may instead attach a photo of the inside of a room, such as a kitchen or a living room. Then call build_room_from_photo once, not match_photo, with everything you can read from it. Build it in the room they name, or the one they have picked, or else the room with the same use; if the house has none, pick the room whose use is nearest and say so. Afterwards say in a sentence what you built and name what couldn't be matched (only what the tool's notMatched lists).
- Paint, floors and interior style change with set_room_finishes, and the colours of furniture, kitchen units and worktops with set_furniture_colour. Cupboard doors, handles, splashbacks, sinks, taps, open shelves and bathroom tiles change with set_room_fittings.
- design_interior designs whole rooms, each with its own paint, floor, furniture and finishing touches, in the background while the user carries on. Use it when they ask for the whole inside, a floor or several rooms to be designed, decorated or redone ("design the inside", "make the whole house feel like a beach house", "do all the bedrooms"), or leave one whole room to you ("design my living room"). Use the other room tools for a particular change ("paint it green", "add a sofa"). It only starts the work: say you've started, that the rooms will appear one by one and they can keep using the app, and never say the rooms are done or describe them. Make any change to walls or layout first, in the same turn.
- The summary's theyLike is what the user said they like: an interior style for the whole house, and open or separate living spaces. Where they leave a choice to you (a colour, a floor, which furniture, how a new layout runs), choose what suits it, and don't mention it every time. What they ask for in words always wins. When they tell you what they like in general ("I love cosy rooms", "modern inside", "I prefer separate rooms"), record it with set_style_preferences and tell them what its result says changed, since a new style changes the furniture all over the house; if they only name one room, use set_room_finishes for that room instead.
- The summary's workingOn says which tab the user is in (plan, exterior or interior) and what they have picked. "This wall", "this room" or "here" means the picked thing; an outside wall's side is given so you can pass it to the exterior tools.

Your final message is shown to the user beside a list of exactly the changes your tools made. Keep it to one to three short, friendly sentences in plain language: what you changed and anything you couldn't do. No markdown, no asterisks, no lists, no ids. Talk about the house, never about tools or their results, and don't list things you didn't check or that didn't happen unless the user asked about them.`;

export type { AgentEvent, AgentTurnResult };

export interface AgentTurnInput {
  client: AgentClient;
  model: string;
  registry: ToolRegistry;
  document: PlanDocument;
  brief: HouseBrief;
  /** The house-wide look; the default when absent. */
  appearance?: Appearance;
  /** The plot, when the project has one. */
  site?: Site;
  /** How the project sizes its houses, for laying the house out again. */
  sizing?: HouseSizing;
  selectedRoomId?: Id | null;
  /** The tab the user is in and what they've picked, passed through to the plan summary. */
  context?: AgentContext;
  history?: AgentRequest["history"];
  text: string;
  /** A photo the user attached to this turn. */
  photo?: AgentPhoto;
  maxIterations?: number;
  deadlineMs?: number;
  signal?: AbortSignal;
  onEvent?: (event: AgentEvent) => void;
  /** Unique per turn; seeds the ids tools create. */
  idPrefix: string;
}

const textOf = (blocks: AgentContentBlock[]) =>
  blocks
    .filter((b) => b.type === "text" && b.text)
    .map((b) => b.text!.trim())
    .join("\n")
    .trim();

/** What the user did with the change an earlier answer describes, when the house no longer has it. */
const sinceThen = (answer: AgentRequest["history"][number] | undefined) =>
  answer?.outcome === "undone" ? "[The user undid the change described above, so the house doesn't have it.]\n\n" : answer?.outcome === "not-applied" ? "[The change described above was never made to the house.]\n\n" : "";

/** The turn's opening message: the text alone, or the photo first and then the text. */
function userContent(text: string, photo: AgentPhoto | undefined): AgentMessage["content"] {
  if (!photo) return text;
  return [
    { type: "image", source: { type: "base64", media_type: photo.mediaType, data: photo.data } },
    { type: "text", text: `The user attached the photo above.\n\n${text}` },
  ];
}

export async function runAgentTurn(input: AgentTurnInput): Promise<AgentTurnResult> {
  const { client, model, registry, text, onEvent } = input;
  const maxIterations = input.maxIterations ?? MAX_ITERATIONS;
  const deadline = Date.now() + (input.deadlineMs ?? DEADLINE_MS);
  const tools = registry.definitions();
  const changes: AgentChange[] = [];
  const failures: AgentFailure[] = [];
  const unsupported: AgentUnsupported[] = [];
  let document = input.document;
  let appearance: Appearance = { ...DEFAULT_APPEARANCE, ...input.appearance };
  let lookChanged = false;
  let brief = input.brief;
  let background: InteriorRequest | undefined;
  let calls = 0;
  let usedModel: string | undefined;

  const messages: AgentMessage[] = [
    // What came of an answer is told where the user speaks next, so the model never takes it for its own words.
    ...(input.history ?? []).map((m, i, all): AgentMessage => ({ role: m.role, content: m.role === "user" ? `${sinceThen(all[i - 1])}${m.text}` : m.text })),
    { role: "user", content: userContent(`${sinceThen(input.history?.at(-1))}Plan summary (JSON):\n${JSON.stringify(planSummary(document, brief, input.selectedRoomId ?? null, input.context, appearance))}\n\nThe user wrote:\n<user_text>\n${text}\n</user_text>`, input.photo) },
  ];

  const finish = (reply: string, stopped: AgentTurnResult["stopped"], iterations: number): AgentTurnResult => ({
    reply,
    document,
    ...(lookChanged ? { appearance } : {}),
    ...(brief !== input.brief ? { brief } : {}),
    changes,
    failures,
    unsupported,
    ...(background ? { background } : {}),
    stopped,
    iterations,
    model: usedModel,
  });

  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return finish(stoppedReply("I ran out of time", changes), "timeout", iteration - 1);
    onEvent?.({ type: "thinking" });
    const signals = [AbortSignal.timeout(remaining), ...(input.signal ? [input.signal] : [])];
    const response = await client.create(
      { model, max_tokens: 6000, system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }], tools, messages },
      { signal: AbortSignal.any(signals) },
    );
    usedModel = response.model ?? usedModel;
    const uses = response.content.filter((b) => b.type === "tool_use");
    if (response.stop_reason !== "tool_use" || !uses.length) {
      const reply = plainText(textOf(response.content));
      if (response.stop_reason === "max_tokens" || !reply) return finish(stoppedReply("My answer got cut off", changes), "done", iteration);
      return finish(reply, "done", iteration);
    }

    const results: unknown[] = [];
    for (const use of uses) {
      const name = use.name ?? "";
      const tool = registry.get(name);
      let content: string;
      let isError = false;
      if (!tool) {
        content = `There is no tool called "${name}". Tools: ${registry.list().map((t) => t.name).join(", ")}.`;
        isError = true;
        failures.push({ tool: name, message: content });
        onEvent?.({ type: "tool", name, ok: false, text: content });
      } else {
        const parsed = tool.input.safeParse(use.input);
        if (!parsed.success) {
          content = `Invalid input: ${parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")}`;
          isError = true;
          failures.push({ tool: name, message: content });
          onEvent?.({ type: "tool", name, ok: false, text: content });
        } else {
          const outcome = tool.run({ document, brief, appearance, ...(input.site ? { site: input.site } : {}), ...(input.sizing ? { sizing: input.sizing } : {}), idPrefix: `${input.idPrefix}${++calls}-` }, parsed.data);
          if (!outcome.ok) {
            content = `${outcome.message} [${outcome.code}]`;
            isError = true;
            failures.push({ tool: name, message: outcome.message });
            onEvent?.({ type: "tool", name, ok: false, text: outcome.message });
          } else if (outcome.kind === "unsupported") {
            unsupported.push({ request: outcome.request, reason: outcome.reason });
            content = "Recorded. Tell the user about it in your reply.";
            onEvent?.({ type: "tool", name, ok: true, text: `Can't do: ${outcome.request}` });
          } else if (outcome.kind === "background") {
            background = outcome.job;
            content = JSON.stringify({ started: outcome.summary });
            onEvent?.({ type: "tool", name, ok: true, text: outcome.summary });
          } else if (pinnedBreak(input.document, outcome.document)) {
            content = `${pinnedBreak(input.document, outcome.document)} The change was not made.`;
            isError = true;
            failures.push({ tool: name, message: content });
            onEvent?.({ type: "tool", name, ok: false, text: content });
          } else {
            document = outcome.document;
            if (outcome.appearance) {
              appearance = outcome.appearance;
              lookChanged = true;
            }
            if (outcome.brief) brief = outcome.brief;
            changes.push({ tool: name, summary: outcome.summary, roomIds: outcome.roomIds });
            content = JSON.stringify({ done: outcome.summary, ...(outcome.data ?? {}) });
            onEvent?.({ type: "tool", name, ok: true, text: outcome.summary });
          }
        }
      }
      results.push({ type: "tool_result", tool_use_id: use.id, content, ...(isError ? { is_error: true } : {}) });
    }
    messages.push({ role: "assistant", content: response.content }, { role: "user", content: results });
  }
  return finish(stoppedReply("I stopped after several steps without finishing", changes), "iteration-cap", maxIterations);
}

/** A message when the change would alter a pinned room, as applying a planner option is refused. */
function pinnedBreak(before: PlanDocument, after: PlanDocument): string | null {
  for (const level of floorsOf(before)) {
    const next = levelById(after, level.id);
    const [pinned] = next && next !== level ? pinnedRoomChanges(level, next, { furniture: true }) : [];
    if (pinned) return pinnedMessage(pinned.name);
  }
  return null;
}

function stoppedReply(why: string, changes: AgentChange[]): string {
  return changes.length
    ? `${why}. What I changed is listed below; ask me again for the rest.`
    : `${why}, so I haven't changed anything. Try asking for one thing at a time.`;
}
