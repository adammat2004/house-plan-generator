import { runFillJob, type FillJob } from "./fillJobs";

/** Plans rooms off the page's own thread, so drawing stays smooth while a big house is worked out. */
self.onmessage = (event: MessageEvent<{ n: number; job: FillJob }>) => {
  self.postMessage({ n: event.data.n, answer: runFillJob(event.data.job) });
};
