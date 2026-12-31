"use client";

import { useEffect, useRef, useState } from "react";
import type { AgentPhoto } from "@/domain/agent/request";
import { assessHouse } from "@/domain/design/analysis";
import { planSuggestions } from "@/domain/design/suggestions";
import { IconButton } from "@/components/ui/controls";
import { ChevronLeftIcon, CloseIcon, ImageIcon, SendIcon, SparkleIcon, WarningIcon } from "@/components/ui/icons";
import { useAreaText } from "@/components/units";
import { assistant, design, editor, editorStores, useAssistantState, useDocumentState, useProjectState, useSessionState } from "../../state/editor";
import { focusOf } from "../../state/outside";
import { PHOTO_ONLY_REQUEST, ROOM_PHOTO_REQUEST } from "../../state/startMessage";
import { stepAvailable } from "../../state/steps";
import { chatFolded, inRefine, type Mode } from "../../state/stores";
import { goToStep } from "../shell/tools";
import { Turn } from "../assistant/AssistantTab";
import { askWithPhoto } from "../assistant/askWithPhoto";
import { PhotoInput } from "../assistant/RoomPhotoButton";
import { Message } from "../designer/AiDesignerPanel";

/** What to try in each tab, shown as chips over the message box. Each is something the assistant's tools can do. */
const EXAMPLES: Record<Mode, string[]> = {
  plan: ["Make the kitchen bigger", "Add a downstairs toilet", "Swap bedroom 2 and the study"],
  exterior: ["Stone on the front, render on the sides", "Add a porch over the front door", "Sash windows with shutters at the front"],
  interior: ["Add a window to the living room", "Make the main bedroom bigger", "Add an ensuite to the main bedroom"],
};

const PLACEHOLDER: Record<Mode, string> = {
  plan: "Ask for a change, or pick a room first",
  exterior: "Or say it: stone on the front, sash windows…",
  interior: "Ask for a change to a room",
};

const INTRO: Record<Mode, string> = {
  plan: "Tell me what to change and I'll change the plan. Every change comes with Keep and Undo.",
  exterior: "Tell me how the outside should look: facings wall by wall, window styles, a porch, a chimney or dormers.",
  interior: "Pick a room on the plan and tell me what it needs. I can change rooms, paint, floors and furniture colours, or build a kitchen or living room from a photo you add.",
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
      {quick ? <QuickChat mode={mode} reach={reach} /> : <AssistantChat mode={mode} reach={reach} />}
    </aside>
  );
}

function AssistantChat({ mode, reach }: { mode: Mode; reach: Reach }) {
  const turns = useAssistantState((s) => s.turns);
  const running = useAssistantState((s) => s.running);
  const progress = turns.at(-1)?.steps.length ?? 0;
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [turns.length, running, progress]);
  return (
    <>
      <div className="chat-log" ref={log} aria-live="polite" data-testid="assistant-log">
        <Opening />
        {reach !== "open" && <NeedsPlan reach={reach} />}
        {reach === "open" && !turns.length && <p className="ai-note chat-intro">{INTRO[mode]}</p>}
        {turns.map((turn) => (
          <Turn key={turn.id} turn={turn} />
        ))}
      </div>
      {mode === "exterior" ? !turns.length && <Examples examples={EXAMPLES.exterior} busy={running} onSend={(text) => void askWithPhoto(text)} /> : <AssistantComposer mode={mode} reach={reach} />}
    </>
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
      examples={EXAMPLES[mode]}
      label="Ask the assistant"
      testIds={{ input: "assistant-input", send: "assistant-send" }}
      onSend={sendFrom(reach, (text, photo) => void askWithPhoto(text, photo))}
      photos
    />
  );
}

/**
 * The message box in Outside's bar. What's said and done shows in a card over
 * the house, which opens when a message goes and from the button here.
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
      <div className="dock-composer" onSubmit={() => setFolded(false)}>
        {quick ? <QuickComposer mode="exterior" reach="open" /> : <AssistantComposer mode="exterior" reach="open" />}
      </div>
    </>
  );
}

/** The built-in chat, for when the AI assistant isn't set up: room changes come back as options to apply. */
function QuickChat({ mode, reach }: { mode: Mode; reach: Reach }) {
  const chat = useSessionState((s) => s.designer.chat);
  const running = useSessionState((s) => s.designer.status === "running");
  const plan = useDocumentState((s) => s.history.present);
  const areaText = useAreaText();
  const facts = assessHouse(plan);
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
        {reach === "open" && !chat.length && (
          <p className="ai-summary" data-testid="ai-summary">
            {areaText(facts.totalArea)} · {facts.bedrooms} bed · {facts.bathrooms} bath{facts.storeys ? ` · ${facts.storeys} storeys` : ""}
          </p>
        )}
        {chat.map((m) => (
          <Message key={m.id} message={m} />
        ))}
        {running && <p className="ai-thinking">Working on it…</p>}
      </div>
      {mode !== "exterior" && <QuickComposer mode={mode} reach={reach} />}
    </>
  );
}

function QuickComposer({ mode, reach }: { mode: Mode; reach: Reach }) {
  const running = useSessionState((s) => s.designer.status === "running");
  const plan = useDocumentState((s) => s.history.present);
  return (
    <Composer
      mode={mode}
      reach={reach}
      busy={running}
      examples={mode === "plan" && reach === "open" ? planSuggestions(plan).slice(0, 3) : []}
      label="Tell me what you want to change"
      testIds={{ input: "ai-input", send: "ai-send" }}
      onSend={sendFrom(reach, (text) => void design.ask(text))}
    />
  );
}

/** Things to try, each sent as it's picked. */
function Examples({ examples, busy, onSend }: { examples: string[]; busy: boolean; onSend: (text: string) => void }) {
  return (
    <div className="chat-chips" data-testid="chat-examples">
      {examples.map((e) => (
        <button key={e} type="button" className="chat-chip" disabled={busy} onClick={() => onSend(e)}>
          {e}
        </button>
      ))}
    </div>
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

function NeedsPlan({ reach }: { reach: Reach }) {
  const focus = useSessionState((s) => s.designer.focusPlanId);
  const label = useProjectState((p) => p.plans.find((plan) => plan.id === (focus ?? p.activePlanId))?.label);
  const readOnly = useSessionState((s) => s.readOnly);
  if (reach === "opens") {
    return (
      <div className="assistant-unavailable" data-testid="assistant-step-note">
        <p>Ask me for a change from here.</p>
        <p className="ai-note">I&apos;ll open {label ? `“${label}”` : "the plan"} in Floor plan and change it there, so you can see what I did.</p>
      </div>
    );
  }
  return (
    <div className="assistant-unavailable" data-testid="assistant-step-note">
      {readOnly ? (
        <p>This plan is read-only here.</p>
      ) : (
        <>
          <p>Generate layouts first.</p>
          <p className="ai-note">Once there&apos;s a plan, ask me for changes from any step.</p>
        </>
      )}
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
  examples,
  label,
  testIds,
  onSend,
  photos = false,
}: {
  mode: Mode;
  reach: Reach;
  hold?: string;
  busy: boolean;
  examples: string[];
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
  const send = (value = text) => {
    const words = value.trim() || (photo ? PHOTO_REQUEST[mode] : "");
    if (!words || busy || disabled) return;
    setText("");
    setPhoto(null);
    onSend(words, photo ?? undefined);
  };
  return (
    <div className="chat-footer">
      {!disabled && mode !== "exterior" && examples.length > 0 && <Examples examples={examples} busy={busy} onSend={send} />}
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
          placeholder={hold ?? (disabled ? "Generate layouts to make changes" : reach === "opens" ? "Ask for a change to the plan" : PLACEHOLDER[mode])}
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
