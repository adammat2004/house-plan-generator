"use client";

import { runFillJob, type FillAnswer, type FillJob } from "./fillJobs";

/** Runs planning jobs in a worker, one at a time. Asking again drops whatever it was still working on. */
export class RoomPlanner {
  private worker: Worker | null = null;
  private n = 0;
  private waiting: { n: number; done: (answer: FillAnswer | null) => void } | null = null;

  /** The answer, or null when something newer was asked first. */
  ask(job: FillJob): Promise<FillAnswer | null> {
    if (this.waiting) this.stop();
    const n = ++this.n;
    return new Promise((done) => {
      this.waiting = { n, done };
      const answered = (answer: FillAnswer) => {
        if (this.waiting?.n !== n) return;
        this.waiting = null;
        done(answer);
      };
      try {
        this.worker ??= new Worker(new URL("./fill.worker.ts", import.meta.url), { type: "module" });
      } catch {
        // No workers here: plan on the page itself.
        setTimeout(() => answered(runFillJob(job)), 0);
        return;
      }
      this.worker.onmessage = (event: MessageEvent<{ n: number; answer: FillAnswer }>) => event.data.n === n && answered(event.data.answer);
      this.worker.onerror = () => {
        this.worker?.terminate();
        this.worker = null;
        answered(runFillJob(job));
      };
      this.worker.postMessage({ n, job });
    });
  }

  stop() {
    this.worker?.terminate();
    this.worker = null;
    this.waiting?.done(null);
    this.waiting = null;
  }
}
