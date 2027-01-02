import { createStore } from "zustand/vanilla";
import type { AgentChange, AgentFailure, AgentStreamEvent, AgentUnsupported, InteriorRequest } from "@/domain/agent/types";
import type { AgentContext, AgentPhoto } from "@/domain/agent/request";
import type { Id, PlanDocument } from "@/domain/plan/types";
import { validateDocument } from "@/domain/commands";
import type { IdeaHouse } from "@/domain/agent/ideas";
import { DEFAULT_APPEARANCE, type Appearance } from "@/domain/project/schema";
import { levelOf } from "@/domain/plan/levels";
import { generationPlot } from "@/domain/project/site";
import { mergeInteriors } from "@/domain/interior/mergeInteriors";
import { tracedSite } from "@/domain/site/fit";
import { HISTORY_LIMIT } from "./history";
import type { EditorActions, EditorStores } from "./stores";

/**
 * The editor's side of the assistant: the chat, kept across turns, and what
 * each turn did to the plan. A turn's changes wait as a preview on the canvas; accepting them lands them as one history step, so
 * the ordinary undo and redo (and this panel's Undo) step over a whole turn.
 * The server holds no state; every turn sends the plan and the chat.
 */

export interface AssistantStep {
  id: number;
  ok: boolean;
  text: string;
}

export interface AssistantTurn {
  id: number;
  text: string;
  status: "running" | "done" | "error";
  /** Live progress while the turn runs. */
  steps: AssistantStep[];
  reply?: string;
  changes: AgentChange[];
  failures: AgentFailure[];
  unsupported: AgentUnsupported[];
  /** Changes wait on the canvas as a preview until accepted; nothing is in the history before that. */
  decision: "pending" | "accepted" | "discarded";
  /** The plan the turn started from and the one it made; set when it changed the plan. */
  before?: PlanDocument;
  after?: PlanDocument;
  /** The house-wide look before and after; set when the turn changed it (the roof, the overall colours). */
  lookBefore?: Appearance;
  lookAfter?: Appearance;
  /** A look change that waits with the plan preview and lands when it's accepted. */
  lookPending?: Appearance;
  /** The user has accepted it, so the buttons go away. */
  kept: boolean;
  /** A photo sent with the request, as a data URL to show in the chat. */
  photoUrl?: string;
  error?: string;
  /** It started designing rooms in the background, or says why it couldn't. */
  background?: string;
}

export interface AssistantState {
  turns: AssistantTurn[];
  running: boolean;
  /** Whether the server has an AI key: "no" shows the unavailable state. */
  available: "unknown" | "yes" | "no";
  /** What a project's chat opens by saying: how its rooms were made when the AI couldn't read the description. */
  opening: { projectId: Id; text: string } | null;
}

/** Where a turn's changes stand against the plan as it is now. */
export type TurnStatus = "none" | "pending" | "discarded" | "applied" | "reverted" | "moved-on";

/** A version's name from the request that made it: its first line, sentence-cased, at most 60 characters. */
export function versionLabel(text: string): string {
  const line = text.trim().split(/\n/)[0].replace(/\s+/g, " ").replace(/[.!?]+$/, "");
  const short = line.length > 60 ? `${line.slice(0, 57).replace(/\s+\S*$/, "")}…` : line;
  return short ? short[0].toUpperCase() + short.slice(1) : "AI change";
}

/** Longer than the server's own 50 s limit, so its answer arrives first. */
export const ASSISTANT_TIMEOUT_MS = 65_000;
const HISTORY_TURNS = 8;

/** The staged preview of a turn, as the canvas knows it. */
export const stageId = (turnId: number) => `assistant-${turnId}`;
/** The turn a staged preview belongs to, or null for any other staged option. */
export const assistantTurnOf = (proposalId: string): number | null => {
  const m = /^assistant-(\d+)$/.exec(proposalId);
  return m ? Number(m[1]) : null;
};

export function createAssistant(
  stores: EditorStores,
  editor: EditorActions,
  endpoint = "/api/design/agent",
  timeoutMs = ASSISTANT_TIMEOUT_MS,
  /** The tab the user is in and what they've picked, sent with each turn. */
  contextOf?: () => AgentContext | null,
  /** Starts designing rooms in the background, and says how that went. */
  designRooms?: (request: InteriorRequest) => string,
) {
  const store = createStore<AssistantState>(() => ({ turns: [], running: false, available: "unknown", opening: null }));
  let nextTurn = 1;
  let nextStep = 1;

  const patchTurn = (id: number, patch: (turn: AssistantTurn) => Partial<AssistantTurn>) =>
    store.setState((s) => ({ turns: s.turns.map((t) => (t.id === id ? { ...t, ...patch(t) } : t)) }));
  const present = () => stores.documents.getState().history.present;
  /** The turn's preview, while it is still on the canvas over the plan it was made from. */
  const stagedFor = (turn: AssistantTurn) => {
    const staged = stores.documents.getState().staged;
    return staged?.proposalId === stageId(turn.id) && staged.source === present();
  };
  const look = () => stores.project.getState().appearance;

  /** How this project sizes its houses, in case the assistant lays the house out again. */
  const sizingNow = () => {
    const { sizing, site } = stores.project.getState();
    const auto = sizing?.footprint === "auto";
    const plot = generationPlot({ site, sizing });
    const fit = auto ? tracedSite(site)?.fit : undefined;
    return { footprint: auto ? ("auto" as const) : ("source" as const), ...(plot ? { plot } : {}), ...(fit ? { fit } : {}) };
  };

  /** The plot's size and gaps, never the traced boundary: that says where the user lives. */
  const plotNow = () => {
    const site = stores.project.getState().site;
    return site ? { setbacks: site.setbacks, ...(site.plot ? { plot: site.plot } : {}), ...(site.place ? { place: site.place } : {}) } : null;
  };

  /** What became of a turn's change, when the house doesn't have it: the user undid it, or it was never applied. */
  const outcomeOf = (turn: AssistantTurn): { outcome?: "undone" | "not-applied" } => {
    if (turn.error) return { outcome: "not-applied" };
    const { past, present: now } = stores.documents.getState().history;
    if (turn.after && turn.after !== now && !past.includes(turn.after)) {
      // Once the history is full its oldest steps are forgotten, not undone.
      const forgotten = past.length >= HISTORY_LIMIT && !!turn.before && !past.includes(turn.before) && now !== turn.before;
      return forgotten ? {} : { outcome: "undone" };
    }
    return !turn.after && actions.statusOf(turn) === "reverted" ? { outcome: "undone" } : {};
  };

  /** Reads the response's lines as they arrive. */
  async function readEvents(response: Response, onEvent: (event: AgentStreamEvent) => void) {
    const reader = response.body?.getReader();
    if (!reader) throw new Error("No response body");
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) onEvent(JSON.parse(line) as AgentStreamEvent);
        newline = buffer.indexOf("\n");
      }
      if (done) break;
    }
    if (buffer.trim()) onEvent(JSON.parse(buffer) as AgentStreamEvent);
  }

  const actions = {
    store,

    async checkAvailable(): Promise<boolean> {
      try {
        const response = await fetch(endpoint, { method: "GET" });
        const yes = response.ok && (await response.json()).available === true;
        store.setState({ available: yes ? "yes" : "no" });
        return yes;
      } catch {
        store.setState({ available: "no" });
        return false;
      }
    },

    /** Everything about a plan that the assistant's tools work from, as a turn would send it. */
    houseOf(document: PlanDocument): Omit<IdeaHouse, "focus"> {
      const { appearance, brief } = stores.project.getState();
      const site = plotNow();
      return { document, brief, appearance: appearance ?? DEFAULT_APPEARANCE, sizing: sizingNow(), ...(site ? { site } : {}) };
    },

    /** Sends one request to the assistant and applies what it changes as one undo step. */
    async ask(text: string, options: { photo?: AgentPhoto; marked?: AgentContext["marked"] } = {}): Promise<void> {
      const { photo, marked } = options;
      const request = text.trim();
      if (!request || store.getState().running) return;
      const id = nextTurn++;
      const fail = (error: string) => patchTurn(id, () => ({ status: "error", error }));
      const history = store
        .getState()
        .turns.filter((t) => t.status === "done" && t.reply)
        .slice(-HISTORY_TURNS)
        .flatMap((t) => [
          { role: "user" as const, text: t.text },
          { role: "assistant" as const, text: t.reply!, ...outcomeOf(t) },
        ]);
      store.setState((s) => ({ running: true, turns: [...s.turns, { id, text: request, status: "running", steps: [], changes: [], failures: [], unsupported: [], kept: false, decision: "accepted", ...(photo ? { photoUrl: `data:${photo.mediaType};base64,${photo.data}` } : {}) }] }));
      try {
        const session = stores.session.getState();
        if (actions.hasPending()) return fail("Accept or discard the pending changes first, then ask again.");
        if (stores.documents.getState().staged) return fail("Leave the option you're previewing first, then ask again.");
        if (session.readOnly) return fail("This plan is read-only.");
        const source = present();
        const sourceLook = look();
        const selected = session.selection?.kind === "room" ? session.selection.id : null;
        const base = contextOf?.() ?? undefined;
        const context = base && marked ? { ...base, marked } : base;
        const plot = plotNow();
        let response: Response;
        try {
          response = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: request, history, document: source, brief: stores.project.getState().brief, ...(sourceLook ? { appearance: sourceLook } : {}), ...(plot ? { site: plot } : {}), sizing: sizingNow(), selectedRoomId: selected, ...(context ? { context } : {}), ...(photo ? { photo } : {}) }),
            signal: AbortSignal.timeout(timeoutMs),
          });
        } catch (error) {
          const name = error instanceof Error ? error.name : "";
          if (name === "TimeoutError" || name === "AbortError") return fail("The assistant took too long to answer. Nothing was changed.");
          store.setState({ available: "no" });
          return fail("The assistant couldn't be reached.");
        }
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          if (response.status === 503 || response.status === 404) store.setState({ available: "no" });
          return fail(typeof body?.error === "string" ? body.error : `The assistant failed (${response.status}).`);
        }
        let outcome: AgentStreamEvent | null = null;
        await readEvents(response, (event) => {
          if (event.type === "tool") patchTurn(id, (t) => ({ steps: [...t.steps, { id: nextStep++, ok: event.ok, text: event.text }] }));
          else if (event.type === "result" || event.type === "error") outcome = event;
        });
        const final = outcome as AgentStreamEvent | null;
        if (!final) return fail("The assistant's answer was cut off. Nothing was changed.");
        if (final.type === "error") return fail(final.message);
        if (final.type !== "result") return fail("The assistant's answer wasn't in the expected shape.");
        const { result } = final;
        const done = { status: "done" as const, reply: result.reply, changes: result.changes, failures: result.failures, unsupported: result.unsupported };
        // Begun last, so it works from the house as this turn leaves it.
        const startRooms = () => {
          const said = result.background && designRooms?.(result.background);
          if (said) patchTurn(id, () => ({ background: said }));
        };
        if (!result.changes.length) {
          patchTurn(id, () => done);
          return startRooms();
        }
        if (present() !== source || look() !== sourceLook) {
          // The insides of rooms nobody touched meanwhile can still go in; anything else would undo what the user did.
          const before = present();
          const merged = !result.appearance && !result.brief && mergeInteriors(source, result.document, before);
          if (merged && editor.dispatchBatch(merged.commands)) {
            patchTurn(id, () => ({ ...done, before, after: present() }));
            return startRooms();
          }
          return patchTurn(id, () => ({ ...done, changes: [], error: "The house changed while I was working, so I left it alone. Ask again." }));
        }
        const planChanged = JSON.stringify(result.document) !== JSON.stringify(source);
        const roomIds = [...new Set(result.changes.flatMap((c) => c.roomIds))];
        const first = roomIds[0];
        if (planChanged && !photo && !result.brief) {
          const issue = validateDocument(result.document)[0];
          if (issue) return patchTurn(id, () => ({ ...done, changes: [], error: issue.message || "That change couldn't be applied." }));
          // The result waits as a preview on the canvas; the history only changes when it's accepted.
          patchTurn(id, () => ({ ...done, before: source, after: result.document, decision: "pending" as const, ...(result.appearance ? { lookPending: result.appearance } : {}) }));
          editor.stage({ proposalId: stageId(id), document: result.document, source, roomIds, title: "Assistant's changes", delta: null });
          const level = first ? levelOf(result.document, first) : undefined;
          if (level && first) editor.setActiveLevel(result.document.levels[0].id === level.id ? null : level.id);
          return;
        }
        // A photo, or a whole new layout with its brief, lands as one step without a preview.
        if (planChanged) {
          const applied = editor.replaceDesign(result.document, result.brief);
          if (!applied.ok) return patchTurn(id, () => ({ ...done, changes: [], error: applied.issues[0]?.message ?? "That change couldn't be applied." }));
        } else if (result.brief) editor.setBrief(result.brief);
        const lookPatch: Partial<AssistantTurn> = {};
        if (result.appearance) {
          const lookBefore = look();
          editor.replaceLook(result.appearance, planChanged);
          const lookAfter = look();
          if (lookAfter !== lookBefore && lookBefore && lookAfter) Object.assign(lookPatch, { lookBefore, lookAfter });
        }
        const after = present();
        patchTurn(id, () => ({ ...done, ...(planChanged ? { before: source, after } : {}), ...lookPatch }));
        const level = first ? levelOf(after, first) : undefined;
        if (level && first) {
          editor.setActiveLevel(after.levels[0].id === level.id ? null : level.id);
          editor.select({ kind: "room", id: first });
        }
        startRooms();
      } catch (error) {
        console.error("Assistant turn failed", error);
        fail("Something went wrong reading the assistant's answer. Nothing was changed.");
      } finally {
        store.setState({ running: false });
      }
    },

    /** Where a turn's changes stand now, read from the history so the editor's own undo and redo agree. */
    statusOf(turn: AssistantTurn): TurnStatus {
      if (turn.decision === "pending") return stagedFor(turn) ? "pending" : "discarded";
      if (turn.decision === "discarded") return "discarded";
      const plan: TurnStatus = !turn.after || !turn.before ? "none" : present() === turn.after ? "applied" : present() === turn.before ? "reverted" : "moved-on";
      const outside: TurnStatus = !turn.lookAfter || !turn.lookBefore ? "none" : look() === turn.lookAfter ? "applied" : look() === turn.lookBefore ? "reverted" : "moved-on";
      if (plan === "none") return outside;
      if (outside === "none" || outside === plan) return plan;
      return "moved-on";
    },

    /** Whether a turn's preview is on the canvas waiting for a decision. */
    hasPending(): boolean {
      return store.getState().turns.some((t) => t.decision === "pending" && t.status === "done" && stagedFor(t));
    },

    /** Puts the whole turn into the plan as one history step, so one undo takes all of it back. */
    accept(turnId: number): boolean {
      const turn = store.getState().turns.find((t) => t.id === turnId);
      if (!turn || turn.decision !== "pending" || !turn.after) return false;
      if (!stagedFor(turn)) {
        patchTurn(turnId, () => ({ decision: "discarded" }));
        return false;
      }
      editor.unstage();
      const applied = editor.dispatch({ type: "replaceDocument", document: turn.after });
      if (!applied.ok) {
        patchTurn(turnId, () => ({ decision: "discarded", error: applied.issues[0]?.message ?? "That change couldn't be applied." }));
        return false;
      }
      const lookPatch: Partial<AssistantTurn> = {};
      if (turn.lookPending) {
        const lookBefore = look();
        editor.replaceLook(turn.lookPending);
        const lookAfter = look();
        if (lookAfter !== lookBefore && lookBefore && lookAfter) Object.assign(lookPatch, { lookBefore, lookAfter });
      }
      patchTurn(turnId, () => ({ decision: "accepted", after: present(), lookPending: undefined, ...lookPatch }));
      const first = actions.roomsOf(turn)[0];
      if (first && levelOf(present(), first)) editor.select({ kind: "room", id: first });
      return true;
    },

    /** Drops the preview; the plan was never changed. */
    discard(turnId: number): boolean {
      const turn = store.getState().turns.find((t) => t.id === turnId);
      if (!turn || turn.decision !== "pending") return false;
      if (stagedFor(turn)) editor.unstage();
      patchTurn(turnId, () => ({ decision: "discarded" }));
      return true;
    },

    /** Takes the turn back (the plan with one undo, and the look), while it's the latest change. */
    undo(turnId: number): boolean {
      const turn = store.getState().turns.find((t) => t.id === turnId);
      if (!turn || actions.statusOf(turn) !== "applied") return false;
      if (turn.after && !editor.undo()) return false;
      if (turn.lookBefore) {
        editor.replaceLook(turn.lookBefore);
        // The look put back is a new object; it stands for the turn's "before" from now on.
        patchTurn(turnId, () => ({ lookBefore: look() }));
      }
      return true;
    },

    /** Puts a taken-back turn back, while nothing has been done since. */
    redo(turnId: number): boolean {
      const turn = store.getState().turns.find((t) => t.id === turnId);
      if (!turn || actions.statusOf(turn) !== "reverted") return false;
      if (turn.after && !editor.redo()) return false;
      if (turn.lookAfter) {
        editor.replaceLook(turn.lookAfter);
        patchTurn(turnId, () => ({ lookAfter: look() }));
      }
      return true;
    },

    /** Accepts a turn: its buttons go, and the plan as it now stands is saved as a version named after the request. */
    keep(turnId: number) {
      const turn = store.getState().turns.find((t) => t.id === turnId);
      if (!turn || turn.kept) return;
      patchTurn(turnId, () => ({ kept: true }));
      if (actions.statusOf(turn) === "applied") editor.saveVersion(versionLabel(turn.text));
    },

    /**
     * Shows work done before the editor opened (Home matching a photo) as a
     * finished turn: what was asked, the reply, and what was and wasn't
     * matched. Nothing is applied; the house already has it.
     */
    show(text: string, reply: string, options: { photo?: AgentPhoto; changes?: string[]; unsupported?: string[] } = {}) {
      const id = nextTurn++;
      const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
      const turn: AssistantTurn = {
        id,
        text,
        status: "done",
        steps: [],
        reply,
        changes: (options.changes ?? []).map((summary) => ({ tool: "match_photo", summary: sentence(summary), roomIds: [] })),
        failures: [],
        unsupported: (options.unsupported ?? []).map((request) => ({ request: sentence(request), reason: "" })),
        decision: "accepted",
        kept: true,
        ...(options.photo ? { photoUrl: `data:${options.photo.mediaType};base64,${options.photo.data}` } : {}),
      };
      store.setState((s) => ({ turns: [...s.turns, turn] }));
    },

    clear() {
      if (!store.getState().running) store.setState({ turns: [] });
    },

    /** The rooms a turn changed that still exist, for highlighting. */
    roomsOf(turn: AssistantTurn): Id[] {
      return [...new Set(turn.changes.flatMap((c) => c.roomIds))];
    },
  };
  return actions;
}

export type AssistantActions = ReturnType<typeof createAssistant>;
