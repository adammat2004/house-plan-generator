import { agentRegistry } from "@/domain/agent/allTools";
import { workingIdeas } from "@/domain/agent/ideas";
import type { IdeasAnswer, IdeasRequest } from "./ideas";

/**
 * Tries the assistant's ideas out on a copy of the house, away from the
 * page: some of them (a new floor, another layout) take a second or more.
 */

const answer = (message: IdeasAnswer) => self.postMessage(message);
/** Lets a newer request in between two ideas. */
const breathe = () => new Promise((resolve) => setTimeout(resolve, 0));

let latest = 0;

self.onmessage = async ({ data }: MessageEvent<IdeasRequest>) => {
  latest = data.id;
  let found = 0;
  try {
    for (const idea of workingIdeas(data.house, data.place, agentRegistry)) {
      if (idea) answer({ id: data.id, idea });
      if (idea && ++found >= data.most) break;
      await breathe();
      if (latest !== data.id) return;
    }
  } catch (error) {
    console.error("Working out ideas failed", error);
  }
  answer({ id: data.id, done: true });
};
