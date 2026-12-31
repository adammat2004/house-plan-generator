import { useEffect, useState } from "react";
import type { Idea, IdeaHouse, IdeaPlace } from "@/domain/agent/ideas";
import type { PlanDocument } from "@/domain/plan/types";

/** What the chat suggests, worked out in the background (ideas.worker.ts) for the house as it stands. */

export interface IdeasRequest {
  id: number;
  house: IdeaHouse;
  place: IdeaPlace | "any";
  /** Stop once this many work. */
  most: number;
}
export type IdeasAnswer = { id: number; idea: Idea } | { id: number; done: true };

export interface IdeasFound {
  ideas: Idea[];
  /** Still looking for more. */
  looking: boolean;
}

/** Enough for a few looks at "More ideas". */
const MOST = 16;
/** How long the house and what's picked stay put before ideas are worked out, ms. */
const SETTLE_MS = 200;
const NOTHING: IdeasFound = { ideas: [], looking: false };
const LOOKING: IdeasFound = { ideas: [], looking: true };

/** Ideas already worked out, by plan, so undoing or coming back to a place shows them at once. */
const known = new WeakMap<PlanDocument, Map<string, IdeasFound>>();

let worker: Worker | null = null;
let nextId = 1;
let listener: { id: number; onAnswer: (answer: IdeasAnswer) => void } | null = null;

/** Asks for ideas; a newer request takes the place of one still running. Returns how to stop listening. */
function work(request: Omit<IdeasRequest, "id">, onAnswer: (answer: IdeasAnswer) => void): () => void {
  const id = nextId++;
  try {
    worker ??= new Worker(new URL("./ideas.worker.ts", import.meta.url), { type: "module" });
  } catch (error) {
    console.error("Ideas can't be worked out in this browser", error);
    onAnswer({ id, done: true });
    return () => {};
  }
  listener = { id, onAnswer };
  worker.onmessage = ({ data }: MessageEvent<IdeasAnswer>) => {
    if (listener?.id === data.id) listener.onAnswer(data);
  };
  worker.onerror = (event) => {
    console.error("Working out ideas failed", event.message);
    worker?.terminate();
    worker = null;
    listener?.onAnswer({ id, done: true });
  };
  worker.postMessage({ ...request, id } satisfies IdeasRequest);
  return () => {
    if (listener?.id === id) listener = null;
  };
}

/** The ideas for a house in one place, filling in as they're found; none while `house` is null. */
export function useIdeas(house: IdeaHouse | null, place: IdeaPlace | "any"): IdeasFound {
  const document = house?.document ?? null;
  const key = JSON.stringify([place, { ...house, document: undefined }]);
  const [found, setFound] = useState<{ document: PlanDocument | null; key: string; result: IdeasFound }>({ document: null, key: "", result: LOOKING });

  useEffect(() => {
    if (!document || known.get(document)?.has(key)) return;
    let stop = () => {};
    const timer = setTimeout(() => {
      const ideas: Idea[] = [];
      const [where, rest] = JSON.parse(key) as [IdeaPlace | "any", Omit<IdeaHouse, "document">];
      stop = work({ house: { document, ...rest }, place: where, most: MOST }, (answer) => {
        const looking = "idea" in answer;
        if ("idea" in answer) ideas.push(answer.idea);
        const result = { ideas: [...ideas], looking };
        if (!looking) {
          if (!known.has(document)) known.set(document, new Map());
          known.get(document)!.set(key, result);
        }
        setFound({ document, key, result });
      });
    }, SETTLE_MS);
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [document, key]);

  if (!document) return NOTHING;
  return known.get(document)?.get(key) ?? (found.document === document && found.key === key ? found.result : LOOKING);
}
