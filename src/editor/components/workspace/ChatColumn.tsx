"use client";

import { useEffect, useRef, useState } from "react";
import { assessHouse } from "@/domain/design/analysis";
import { planSuggestions } from "@/domain/design/suggestions";
import { IconButton } from "@/components/ui/controls";
import { ChevronLeftIcon, CloseIcon, SendIcon, SparkleIcon, WarningIcon } from "@/components/ui/icons";
import { useAreaText } from "@/components/units";
import { assistant, design, editor, editorStores, useAssistantState, useDocumentState, useProjectState, useSessionState } from "../../state/editor";
import { focusOf } from "../../state/outside";
import { stepAvailable } from "../../state/steps";
import { chatFolded, inRefine, type Mode } from "../../state/stores";
import { goToStep } from "../shell/tools";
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
 * Where a message goes: straight to the open plan in Edit plan; from any
 * other step, to the plan in focus, which opens in Edit plan first; nowhere
 * until there are layouts to change, or when the plan is read-only.
 */
type Reach = "open" | "opens" | "none";

/** Sends a message, opening the plan in Edit plan first when it isn't open, so the change happens where it can be seen. */
function sendFrom(reach: Reach, send: (text: string) => void) {
  return (text: string) => {
    if (reach === "opens") goToStep("refine");
    send(text);
  };
}

/**
 * The design chat, docked beside the house on every step and in every tab.
 * With the AI assistant set up it's the assistant: each turn's changes land
 * at once as one undo step, listed under the reply with Keep (which saves a
 * version) and Undo. Without it, the built-in quick chat offers options to
 * apply. Changes are made to an open plan, so asking from another step opens
 * the plan in focus first; before there are layouts, a note says so.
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
      {quick ? <QuickChat mode={mode} reach={reach} /> : <AssistantChat mode={mode} reach={reach} />}
    </aside>
  );
}

function AssistantChat({ mode, reach }: { mode: Mode; reach: Reach }) {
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
        {reach !== "open" && <NeedsPlan reach={reach} />}
        {reach === "open" && !turns.length && <p className="ai-note chat-intro">{INTRO[mode]}</p>}
        {turns.map((turn) => (
          <Turn key={turn.id} turn={turn} />
        ))}
      </div>
      <Composer
        mode={mode}
        reach={reach}
        hold={pending ? "Accept or discard the changes first" : undefined}
        busy={running}
        examples={EXAMPLES[mode]}
        label="Ask the assistant"
        testIds={{ input: "assistant-input", send: "assistant-send" }}
        onSend={sendFrom(reach, (text) => void assistant.ask(text))}
      />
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
          <p className="ai-note">It can change rooms on the plan. Exterior and interior changes need the assistant.</p>
        </div>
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
      <Composer
        mode={mode}
        reach={reach}
        busy={running}
        examples={mode === "plan" && reach === "open" ? planSuggestions(plan).slice(0, 3) : []}
        label="Tell me what you want to change"
        testIds={{ input: "ai-input", send: "ai-send" }}
        onSend={sendFrom(reach, (text) => void design.ask(text))}
      />
    </>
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
        <p className="ai-note">I&apos;ll open {label ? `“${label}”` : "the plan"} in Edit plan and change it there, so you can see what I did.</p>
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
}: {
  mode: Mode;
  reach: Reach;
  hold?: string;
  busy: boolean;
  examples: string[];
  label: string;
  testIds: { input: string; send: string };
  onSend: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const disabled = reach === "none" || !!hold;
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
          placeholder={hold ?? (disabled ? "Generate layouts to make changes" : reach === "opens" ? "Ask for a change to the plan" : PLACEHOLDER[mode])}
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
