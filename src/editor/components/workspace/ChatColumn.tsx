"use client";

import { useEffect, useRef, useState } from "react";
import { assessHouse } from "@/domain/design/analysis";
import { planSuggestions } from "@/domain/design/suggestions";
import { IconButton } from "@/components/ui/controls";
import { ChevronLeftIcon, CloseIcon, SendIcon, SparkleIcon, WarningIcon } from "@/components/ui/icons";
import { useAreaText } from "@/components/units";
import { assistant, design, editor, editorStores, useAssistantState, useDocumentState, useSessionState } from "../../state/editor";
import { focusOf } from "../../state/outside";
import { chatFolded, inRefine, type Mode } from "../../state/stores";
import { Turn } from "../assistant/AssistantTab";
import { Message } from "../designer/AiDesignerPanel";

/** What to try in each tab, shown as chips over the message box. Each is something the assistant's tools can do. */
const EXAMPLES: Record<Mode, string[]> = {
  plan: ["Make the kitchen bigger", "Add a downstairs toilet", "Swap bedroom 2 and the study"],
  exterior: ["Stone on the front, render on the sides", "Add a porch over the front door", "Sash windows with shutters at the front"],
  interior: ["Add a window to the living room", "Make the main bedroom bigger", "Add an ensuite to the main bedroom"],
};

const PLACEHOLDER: Record<Mode, string> = {
  plan: "Ask for a change, or pick a room first",
  exterior: "Try: stone on the front, render on the sides",
  interior: "Ask for a change to a room",
};

const INTRO: Record<Mode, string> = {
  plan: "Tell me what to change and I'll change the plan. Every change comes with Keep and Undo.",
  exterior: "Tell me how the outside should look: facings wall by wall, window styles, a porch, a chimney or dormers.",
  interior: "Pick a room on the plan and tell me what it needs. I can change rooms, doors and windows; its style, floor and furniture are on the right.",
};

/**
 * The design chat, docked beside the house in every tab. With the AI
 * assistant set up it's the assistant: each turn's changes land at once as
 * one undo step, listed under the reply with Keep (which saves a version)
 * and Undo. Without it, the built-in quick chat offers options to apply.
 * Changes need a plan open, so the other Plan steps show a note instead.
 */
export function ChatColumn() {
  const mode = useSessionState((s) => s.mode);
  const canEdit = useSessionState((s) => inRefine(s) && !s.readOnly);
  const available = useAssistantState((s) => s.available);
  useEffect(() => {
    if (assistant.store.getState().available === "unknown") void assistant.checkAvailable();
  }, []);
  const quick = available === "no";
  const folded = useSessionState(chatFolded);
  const setFolded = (on: boolean) => editorStores.session.setState({ chatFolded: on });
  if (folded) {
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
          <span className="chat-mode">{mode === "plan" ? "Plan" : mode === "exterior" ? "Exterior" : "Interior"}</span>
          <IconButton label="Fold the chat away" onClick={() => setFolded(true)} data-testid="fold-chat">
            <ChevronLeftIcon width={18} height={18} />
          </IconButton>
        </span>
      </header>
      {quick ? <QuickChat mode={mode} canEdit={canEdit} /> : <AssistantChat mode={mode} canEdit={canEdit} />}
    </aside>
  );
}

function AssistantChat({ mode, canEdit }: { mode: Mode; canEdit: boolean }) {
  const turns = useAssistantState((s) => s.turns);
  const running = useAssistantState((s) => s.running);
  const pending = useDocumentState(() => assistant.hasPending());
  const progress = turns.at(-1)?.steps.length ?? 0;
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [turns.length, running, progress]);
  return (
    <>
      <div className="chat-log" ref={log} aria-live="polite" data-testid="assistant-log">
        {!canEdit && <NeedsPlan />}
        {canEdit && !turns.length && <p className="ai-note chat-intro">{INTRO[mode]}</p>}
        {turns.map((turn) => (
          <Turn key={turn.id} turn={turn} />
        ))}
      </div>
      <Composer
        mode={mode}
        disabled={!canEdit || pending}
        placeholder={canEdit && pending ? "Accept or discard the changes first" : undefined}
        busy={running}
        examples={EXAMPLES[mode]}
        label="Ask the assistant"
        testIds={{ input: "assistant-input", send: "assistant-send" }}
        onSend={(text) => void assistant.ask(text)}
      />
    </>
  );
}

/** The built-in chat, for when the AI assistant isn't set up: room changes come back as options to apply. */
function QuickChat({ mode, canEdit }: { mode: Mode; canEdit: boolean }) {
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
          <p className="ai-note">It can change rooms on the plan. Exterior and interior changes need the assistant.</p>
        </div>
        {!canEdit && <NeedsPlan />}
        {canEdit && !chat.length && (
          <p className="ai-summary" data-testid="ai-summary">
            {areaText(facts.totalArea)} · {facts.bedrooms} bed · {facts.bathrooms} bath{facts.storeys ? ` · ${facts.storeys} storeys` : ""}
          </p>
        )}
        {chat.map((m) => (
          <Message key={m.id} message={m} />
        ))}
        {running && <p className="ai-thinking">Working on it…</p>}
      </div>
      <Composer
        mode={mode}
        disabled={!canEdit}
        busy={running}
        examples={mode === "plan" ? planSuggestions(plan).slice(0, 3) : []}
        label="Tell me what you want to change"
        testIds={{ input: "ai-input", send: "ai-send" }}
        onSend={(text) => void design.ask(text)}
      />
    </>
  );
}

function NeedsPlan() {
  return (
    <div className="assistant-unavailable" data-testid="assistant-step-note">
      <p>Open a plan to make changes.</p>
      <p className="ai-note">I change an open plan: pick a layout, or go to Edit plan, and ask me there.</p>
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
  disabled,
  placeholder,
  busy,
  examples,
  label,
  testIds,
  onSend,
}: {
  mode: Mode;
  disabled: boolean;
  placeholder?: string;
  busy: boolean;
  examples: string[];
  label: string;
  testIds: { input: string; send: string };
  onSend: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const send = (value = text) => {
    if (!value.trim() || busy || disabled) return;
    setText("");
    onSend(value.trim());
  };
  return (
    <div className="chat-footer">
      {!disabled && examples.length > 0 && (
        <div className="chat-chips" data-testid="chat-examples">
          {examples.map((e) => (
            <button key={e} type="button" className="chat-chip" disabled={busy} onClick={() => send(e)}>
              {e}
            </button>
          ))}
        </div>
      )}
      <TalkingAbout />
      <form
        className="chat-compose"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <textarea
          aria-label={label}
          placeholder={placeholder ?? (disabled ? "Open a plan to make changes" : PLACEHOLDER[mode])}
          rows={2}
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
        <button type="submit" className="chat-send" aria-label="Send" disabled={!text.trim() || busy || disabled} data-testid={testIds.send}>
          <SendIcon width={16} height={16} />
        </button>
      </form>
    </div>
  );
}
