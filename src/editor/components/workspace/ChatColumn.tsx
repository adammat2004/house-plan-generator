"use client";

import { useEffect, useRef, useState } from "react";
import { inSentence } from "@/domain/agent/ideas";
import type { AgentPhoto } from "@/domain/agent/request";
import { roomsIdeas } from "@/domain/brief/ideas";
import { assessHouse, houseArea } from "@/domain/design/analysis";
import { planSuggestions } from "@/domain/design/suggestions";
import type { PlanDocument } from "@/domain/plan/types";
import { IconButton } from "@/components/ui/controls";
import { ChevronLeftIcon, CloseIcon, ImageIcon, SendIcon, SparkleIcon, WarningIcon } from "@/components/ui/icons";
import { useAreaText } from "@/components/units";
import { assistant, design, editor, editorStores, useAssistantState, useDocumentState, useProjectState, useSessionState } from "../../state/editor";
import { focusOf } from "../../state/outside";
import { PHOTO_ONLY_REQUEST, ROOM_PHOTO_REQUEST } from "../../state/startMessage";
import { useIdeas } from "../../state/ideas";
import { placeOf, stepAvailable, type Place } from "../../state/steps";
import { chatFolded, inRefine, type Mode } from "../../state/stores";
import { goToStep, openPlace } from "../shell/tools";
import { Turn } from "../assistant/AssistantTab";
import { askWithPhoto } from "../assistant/askWithPhoto";
import { PhotoInput } from "../assistant/RoomPhotoButton";
import { picksOf } from "../designer/BriefPanel";
import { Message } from "../designer/AiDesignerPanel";
import { StyleCard, useStyleQuestions } from "./StyleCard";
import { Ideas, Welcome, type ShownIdea } from "./Ideas";

const PLACEHOLDER: Record<Mode, string> = {
  plan: "Ask for a change, or pick a room first",
  exterior: "Or say it: stone on the front, sash windows…",
  interior: "Ask for a change to a room",
};

/** How the chat opens in each place, over its ideas. */
const WELCOME: Record<Place, string> = {
  layout: "What shall we change?",
  outside: "How should it look from the road?",
  inside: "Let's make the rooms yours",
  finish: "Any last touches?",
};

/** What the built-in chat's few suggestions look like as ideas. */
const QUICK_IDEAS: Record<string, Pick<ShownIdea, "icon" | "why">> = {
  "Make the kitchen larger": { icon: "room", why: "The rooms beside it would give a little" },
  "More light in the living room": { icon: "sun", why: "Bigger windows, or more of them" },
  "Open up the kitchen to the living room": { icon: "sofa", why: "One big space to cook, eat and sit in" },
  "Add a utility room": { icon: "storage", why: "Keeps the washing out of the kitchen" },
  "Add a home office": { icon: "desk", why: "Somewhere quiet to work" },
};

/** What a photo sent without words asks for. */
const PHOTO_REQUEST: Record<Mode, string> = {
  plan: "Make my house match this photo.",
  exterior: PHOTO_ONLY_REQUEST,
  interior: ROOM_PHOTO_REQUEST,
};

/**
 * Where a message goes: straight to the open plan in Floor plan; from any
 * other step, to the plan in focus, which opens in Edit plan first; nowhere
 * until there are layouts to change, or when the plan is read-only.
 */
type Reach = "open" | "opens" | "none";

/** Sends a message, opening the floor plan first when it isn't open, so the change happens where it can be seen. */
function sendFrom(reach: Reach, send: (text: string, photo?: AgentPhoto) => void) {
  return (text: string, photo?: AgentPhoto) => {
    if (reach === "opens") goToStep("refine");
    send(text, photo);
  };
}

/**
 * The design chat, docked beside the house on every step and in every tab.
 * With the AI assistant set up it's the assistant: each turn's changes land
 * at once as one undo step, listed under the reply with Keep (which saves a
 * version) and Undo. Without it, the built-in quick chat offers options to
 * apply. Changes are made to an open plan, so asking from another step opens
 * the plan in focus first; before there are layouts, a note says so. In
 * Outside the message box is in the bar under the house (OutsideAsk) and this
 * is a card over the view, shown once something's been said.
 */
export function ChatColumn() {
  const mode = useSessionState((s) => s.mode);
  const refining = useSessionState(inRefine);
  const readOnly = useSessionState((s) => s.readOnly);
  const hasPlans = useProjectState((p) => stepAvailable(p, "refine"));
  const reach: Reach = readOnly ? "none" : refining ? "open" : hasPlans ? "opens" : "none";
  const available = useAssistantState((s) => s.available);
  useEffect(() => {
    if (assistant.store.getState().available === "unknown") void assistant.checkAvailable();
  }, []);
  const quick = available === "no";
  const folded = useSessionState(chatFolded);
  const setFolded = (on: boolean) => editorStores.session.setState(mode === "exterior" ? { outsideChat: !on } : { chatFolded: on });
  if (folded) {
    // Outside, the bar under the house opens it.
    if (mode === "exterior") return null;
    return (
      <aside className="chat-column is-folded" aria-label="Design chat" data-testid="chat-column-folded">
        <button type="button" className="chat-rail-open" aria-label="Open the design chat" data-tooltip="Design with AI" data-tooltip-side="right" onClick={() => setFolded(false)} data-testid="open-chat">
          <SparkleIcon width={20} height={20} />
        </button>
      </aside>
    );
  }
  return (
    <aside className="chat-column" aria-label="Design chat" data-testid="chat-column">
      <header className="chat-header">
        <h2>
          <SparkleIcon width={18} height={18} /> Design with AI
        </h2>
        <span className="chat-header-end">
          <IconButton label="Fold the chat away" onClick={() => setFolded(true)} data-testid="fold-chat">
            <ChevronLeftIcon width={18} height={18} />
          </IconButton>
        </span>
      </header>
      {quick ? (
        <QuickChat mode={mode} reach={reach} />
      ) : (
        <>
          <AssistantChat mode={mode} reach={reach} />
          {mode !== "exterior" && <AssistantComposer mode={mode} reach={reach} />}
        </>
      )}
    </aside>
  );
}

/** The plan a message would change: the one that's open, or the layout in focus. */
function useTargetPlan(reach: Reach): PlanDocument | null {
  const present = useDocumentState((s) => s.history.present);
  const focus = useSessionState((s) => s.designer.focusPlanId);
  if (reach === "none") return null;
  return reach === "opens" && focus ? (editor.planDocument(focus) ?? present) : present;
}

function AssistantChat({ mode, reach }: { mode: Mode; reach: Reach }) {
  const turns = useAssistantState((s) => s.turns);
  const running = useAssistantState((s) => s.running);
  const place = useSessionState(placeOf);
  const plan = useTargetPlan(reach);
  const selection = useSessionState((s) => s.selection);
  // The house as the tools see it, which the look and the rooms asked for are part of.
  useProjectState((p) => p.appearance);
  useProjectState((p) => p.brief);
  const focus = plan && reach === "open" ? focusOf(plan, selection) : null;
  const { ideas, looking } = useIdeas(plan && !running ? { ...assistant.houseOf(plan), focus } : null, place === "finish" ? "any" : mode);
  const asked = new Set(turns.filter((t) => t.status !== "error").map((t) => t.text));
  const fresh = ideas.filter((i) => !asked.has(i.ask));
  const about = !turns.length && focus && fresh[0]?.picked ? (focus.kind === "room" ? inSentence(focus.label) : `the ${focus.label.toLowerCase()}`) : null;
  const progress = turns.at(-1)?.steps.length ?? 0;
  const log = useRef<HTMLDivElement>(null);
  const next = turns.length > 0 && !running && fresh.length > 0;
  useEffect(() => {
    if (turns.length) log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [turns.length, running, progress, next]);
  const pick = (idea: ShownIdea) => {
    // Finish has ideas for every place; each is done where it can be seen.
    if (place === "finish" && idea.place && idea.place !== "plan") {
      openPlace(idea.place === "exterior" ? "outside" : "inside");
      if (idea.place === "exterior") editorStores.session.setState({ outsideChat: true });
      void askWithPhoto(idea.ask);
    } else sendFrom(reach, (text) => void askWithPhoto(text))(idea.ask);
  };
  // What someone likes is asked where rooms are planned and furnished, not over the house outside.
  const readOnly = useSessionState((s) => s.readOnly);
  const asks = !turns.length && !readOnly && (place === "layout" || place === "inside");
  const few = useStyleQuestions().asking !== null && asks;
  const list = !running && <Ideas few={few} key={`${place}-${focus?.id ?? ""}-${turns.length}`} ideas={fresh} looking={looking} busy={running} after={turns.length > 0} onPick={pick} />;
  return (
    <div className="chat-log" ref={log} aria-live="polite" data-testid="assistant-log">
      <Opening />
      {!turns.length ? (
        <Welcome title={reach === "none" ? "What should your house have?" : about ? `Ideas for ${about}` : WELCOME[place]}>
          {reach === "open" ? <p className="ai-note chat-intro">Pick an idea, or tell me in your own words. You can undo anything.</p> : <NeedsPlan reach={reach} />}
        </Welcome>
      ) : (
        reach !== "open" && <NeedsPlan reach={reach} />
      )}
      {asks && <StyleCard beforePlan={reach === "none"} />}
      {turns.map((turn) => (
        <Turn key={turn.id} turn={turn} />
      ))}
      {reach === "none" ? <RoomsIdeas few={few} /> : list}
    </div>
  );
}

function AssistantComposer({ mode, reach }: { mode: Mode; reach: Reach }) {
  const running = useAssistantState((s) => s.running);
  const pending = useDocumentState(() => assistant.hasPending());
  return (
    <Composer
      mode={mode}
      reach={reach}
      hold={pending ? "Accept or discard the changes first" : undefined}
      busy={running}
      label="Ask the assistant"
      testIds={{ input: "assistant-input", send: "assistant-send" }}
      onSend={sendFrom(reach, (text, photo) => void askWithPhoto(text, photo))}
      photos
    />
  );
}

/**
 * The message box in Outside's bar. What's said and done shows in a card over
 * the house, which opens when a message goes and from the button here, and
 * with ideas in it as soon as the box is clicked before anything's been said.
 */
export function OutsideAsk() {
  const quick = useAssistantState((s) => s.available === "no");
  const turns = useAssistantState((s) => s.turns.length);
  const folded = useSessionState(chatFolded);
  const setFolded = (on: boolean) => editorStores.session.setState({ outsideChat: !on });
  return (
    <>
      <button
        type="button"
        className={`dock-chat${folded ? "" : " is-active"}`}
        aria-label={folded ? "Open the design chat" : "Close the design chat"}
        aria-expanded={!folded}
        data-tooltip={folded ? (turns ? "What you've asked for" : "Design with AI") : "Close the chat"}
        data-tooltip-side="top"
        onClick={() => setFolded(!folded)}
        data-testid={folded ? "open-chat" : "close-chat"}
      >
        <SparkleIcon width={18} height={18} />
      </button>
      <div className="dock-composer" onSubmit={() => setFolded(false)} onFocus={(e) => e.target instanceof HTMLTextAreaElement && !turns && !quick && setFolded(false)}>
        {quick ? <QuickComposer mode="exterior" reach="open" /> : <AssistantComposer mode="exterior" reach="open" />}
      </div>
    </>
  );
}

/** The built-in chat, for when the AI assistant isn't set up: room changes come back as options to apply. */
function QuickChat({ mode, reach }: { mode: Mode; reach: Reach }) {
  const chat = useSessionState((s) => s.designer.chat);
  const running = useSessionState((s) => s.designer.status === "running");
  const plan = useTargetPlan(reach);
  const areaText = useAreaText();
  const facts = plan && assessHouse(plan);
  const readOnly = useSessionState((s) => s.readOnly);
  const place = useSessionState(placeOf);
  const asks = !chat.length && !readOnly && (place === "layout" || place === "inside");
  const few = useStyleQuestions().asking !== null && asks;
  const asked = new Set(chat.filter((m) => m.role === "user").map((m) => m.text));
  // It can only change rooms, so it has nothing to suggest for the outside.
  const ideas = plan && mode !== "exterior" ? planSuggestions(plan).filter((text) => !asked.has(text)) : [];
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [chat.length, running]);
  return (
    <>
      <div className="chat-log" ref={log} aria-live="polite" data-testid="ai-log">
        <div className="assistant-unavailable" data-testid="assistant-unavailable">
          <p>
            <WarningIcon width={16} height={16} /> The AI assistant isn&apos;t set up, so this is the built-in quick chat.
          </p>
          <p className="ai-note">It can change rooms on the plan. Changes to the outside and inside need the assistant.</p>
        </div>
        <Opening />
        {reach !== "open" && <NeedsPlan reach={reach} />}
        {reach === "open" && facts && !chat.length && (
          <p className="ai-summary" data-testid="ai-summary">
            {areaText(houseArea(facts))} · {facts.bedrooms} bed · {facts.bathrooms} bath{facts.storeys ? ` · ${facts.storeys} storeys` : ""}{facts.basement ? " · basement" : ""}
          </p>
        )}
        {chat.map((m) => (
          <Message key={m.id} message={m} />
        ))}
        {running && <p className="ai-thinking">Working on it…</p>}
        {asks && <StyleCard beforePlan={reach === "none"} />}
        {reach === "none" && <RoomsIdeas few={few} />}
        {reach !== "none" && !running && (
          <Ideas
            key={chat.length}
            ideas={ideas.map((text) => ({ id: text, title: text, ask: text, ...(QUICK_IDEAS[text] ?? { icon: "house" as const, why: "" }) }))}
            busy={running}
            few={few}
            after={chat.length > 0}
            onPick={(idea) => sendFrom(reach, (text) => void design.ask(text))(idea.ask)}
          />
        )}
      </div>
      {mode !== "exterior" && <QuickComposer mode={mode} reach={reach} />}
    </>
  );
}

function QuickComposer({ mode, reach }: { mode: Mode; reach: Reach }) {
  const running = useSessionState((s) => s.designer.status === "running");
  return (
    <Composer
      mode={mode}
      reach={reach}
      busy={running}
      label="Tell me what you want to change"
      testIds={{ input: "ai-input", send: "ai-send" }}
      onSend={sendFrom(reach, (text) => void design.ask(text))}
    />
  );
}

/** What this project's chat opens by saying, when the AI couldn't read the description it was started from. */
function Opening() {
  const opening = useAssistantState((s) => s.opening);
  const id = useProjectState((p) => p.id);
  if (!opening || opening.projectId !== id) return null;
  return (
    <div className="assistant-unavailable" data-testid="chat-opening">
      <p>{opening.text} You can change the rooms in Layout.</p>
    </div>
  );
}

/** Before there's a plan: ideas for the list of rooms, which change it straight away. */
function RoomsIdeas({ few }: { few: boolean }) {
  const brief = useProjectState((p) => p.brief);
  const readOnly = useSessionState((s) => s.readOnly);
  if (readOnly) return null;
  const ideas = roomsIdeas(brief, picksOf(brief));
  const pick = ({ id }: ShownIdea) => {
    const idea = ideas.find((i) => i.id === id);
    if (!idea) return;
    goToStep("requirements");
    editor.setBrief(idea.next);
  };
  return <Ideas ideas={ideas.map((i) => ({ ...i, ask: i.title }))} busy={false} few={few} onPick={pick} />;
}

function NeedsPlan({ reach }: { reach: Reach }) {
  const focus = useSessionState((s) => s.designer.focusPlanId);
  const label = useProjectState((p) => p.plans.find((plan) => plan.id === (focus ?? p.activePlanId))?.label);
  const readOnly = useSessionState((s) => s.readOnly);
  if (reach === "none" && !readOnly) return <p className="ai-note chat-intro" data-testid="assistant-step-note">Pick an idea and your list of rooms changes to match. Once you&apos;ve pressed Create, ask me for anything.</p>;
  if (reach === "opens") {
    return (
      <div className="chat-step-note" data-testid="assistant-step-note">
        <p className="ai-note">Ask from here and I&apos;ll open {label ? `“${label}”` : "the plan"} in Floor plan and change it there, so you can see what I did.</p>
      </div>
    );
  }
  return (
    <div className="chat-step-note" data-testid="assistant-step-note">
      <p>This plan is read-only here.</p>
    </div>
  );
}

/** What the user has picked, which "this" in a message refers to. */
function TalkingAbout() {
  const selection = useSessionState((s) => s.selection);
  const label = useDocumentState((s) => focusOf(s.history.present, selection)?.label);
  if (!label) return null;
  return (
    <div className="chat-focus" data-testid="chat-focus">
      <span>Talking about: {label}</span>
      <button type="button" aria-label={`Stop talking about ${label.toLowerCase()}`} onClick={() => editor.select(null)}>
        <CloseIcon width={14} height={14} />
      </button>
    </div>
  );
}

function Composer({
  mode,
  reach,
  hold,
  busy,
  label,
  testIds,
  onSend,
  photos = false,
}: {
  mode: Mode;
  reach: Reach;
  hold?: string;
  busy: boolean;
  label: string;
  testIds: { input: string; send: string };
  onSend: (text: string, photo?: AgentPhoto) => void;
  /** Whether a photo can go with the message. */
  photos?: boolean;
}) {
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState<AgentPhoto | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const disabled = reach === "none" || !!hold;
  const send = () => {
    const words = text.trim() || (photo ? PHOTO_REQUEST[mode] : "");
    if (!words || busy || disabled) return;
    setText("");
    setPhoto(null);
    onSend(words, photo ?? undefined);
  };
  return (
    <div className="chat-footer">
      <TalkingAbout />
      {photo && (
        <div className="chat-photo" data-testid="chat-photo">
          {/* A data URL of the person's own photo: next/image adds nothing here. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`data:${photo.mediaType};base64,${photo.data}`} alt="The photo to send" />
          <span>A room or a house to copy</span>
          <button type="button" aria-label="Remove the photo" onClick={() => setPhoto(null)}>
            <CloseIcon width={14} height={14} />
          </button>
        </div>
      )}
      {photoError && (
        <p className="field-hint is-error" role="alert">
          {photoError}
        </p>
      )}
      <form
        className="chat-compose"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        {photos && (
          <>
            <button type="button" className="chat-attach" aria-label="Add a photo of a room or a house" data-tooltip="Add a photo of a room or a house" disabled={disabled} onClick={() => file.current?.click()} data-testid="chat-add-photo">
              <ImageIcon width={18} height={18} />
            </button>
            <PhotoInput inputRef={file} testId="chat-photo-input" onPhoto={setPhoto} onError={setPhotoError} />
          </>
        )}
        <textarea
          aria-label={label}
          placeholder={hold ?? (disabled ? "Press Create to ask for changes" : reach === "opens" ? "Ask for a change to the plan" : PLACEHOLDER[mode])}
          rows={mode === "exterior" ? 1 : 2}
          value={text}
          maxLength={1000}
          disabled={disabled}
          data-testid={testIds.input}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <button type="submit" className="chat-send" aria-label="Send" disabled={(!text.trim() && !photo) || busy || disabled} data-testid={testIds.send}>
          <SendIcon width={16} height={16} />
        </button>
      </form>
    </div>
  );
}
