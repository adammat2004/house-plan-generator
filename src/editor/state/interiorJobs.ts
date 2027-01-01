import { createStore } from "zustand/vanilla";
import type { RoomDesignReply, RoomDesignRequest } from "@/domain/interior/designRequest";
import { applyCommands } from "@/domain/interior/furnishInStyle";
import { designInShort, interiorCommands, interiorKey, roomDesignCommands, roomFacts, roomInterior, roomsToDesign, type RoomDesign, type RoomFacts, type RoomInterior } from "@/domain/interior/roomDesign";
import { roomAtPoint } from "@/domain/design/analysis";
import type { FurnitureKind, Id, PlanDocument, RoomInteriorStyle } from "@/domain/plan/types";
import { newIdPrefix } from "./ids";
import type { EditorActions, EditorStores } from "./stores";

/**
 * Designing the inside of a house in the background: a queue of rooms, kept
 * in this browser, that goes on while the user does other things.
 *
 *   waiting ─▶ working ─▶ ready ─▶ in ◀─▶ out (put back)
 *      │          ├─▶ failed
 *      └──────────┴─▶ changed (the user did something to the room) or gone
 *
 * Each room is one request. Its answer says what the room should be like,
 * not where things go, and is laid out on the plan as it is when it lands. A
 * room the user has touched since the start is never written over: it waits
 * to be told. Nothing lands in the middle of a drag, a chat turn or a run of
 * undos. The queue and its answers are saved as they come, so a reload (or
 * coming back tomorrow) carries on from the next room.
 */

export type JobRoomStatus = "waiting" | "working" | "ready" | "in" | "out" | "changed" | "gone" | "failed";

export interface JobRoom {
  id: Id;
  name: string;
  status: JobRoomStatus;
  facts: RoomFacts;
  /** What the room was like when the job began: it's only written over while it's still like that. */
  base: string;
  design?: RoomDesign;
  /** What was there before, for putting it back, and what went in. */
  before?: RoomInterior;
  landed?: string;
  noSpace?: FurnitureKind[];
  /** Why it failed. */
  message?: string;
}

export interface InteriorJob {
  projectId: Id;
  planId: Id;
  wishes: string;
  style: RoomInteriorStyle | null;
  startedAt: number;
  rooms: JobRoom[];
  /** Not asking for more rooms: the user stopped it, or something did. */
  stopped: string | null;
  /** The user has been told how it went. */
  told: boolean;
}

export interface InteriorJobsState {
  jobs: Record<Id, InteriorJob>;
}

/** Why finished rooms aren't going in yet, when it isn't just for a moment. */
export type Hold = "undone" | "other-plan" | null;

export interface JobStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface InteriorJobsOptions {
  endpoint?: string;
  storage?: () => JobStorage | null;
  /** Waits before asking again for a room that failed, ms. */
  retryAfter?: number[];
  /** True while the chat is changing the house, which a room landing would spoil. */
  chatBusy?: () => boolean;
  now?: () => number;
  /** How long to wait for another tab to let go of this project's queue, ms. */
  lockWait?: number;
}

/** Rooms asked for at once, after the first has set the look. */
const AT_ONCE = 3;
const REQUEST_TIMEOUT_MS = 65_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const STORAGE_PREFIX = "homedesign.interior-job.";
const keyOf = (projectId: Id) => `${STORAGE_PREFIX}${projectId}`;
const STOPPED_BY_USER = "Stopped. The rooms already done stay.";

/** A short stand-in for a room's contents (cyrb53): enough to tell whether they're the same. */
function digest(text: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
const contentsOf = (document: PlanDocument, roomId: Id): string | null => {
  const interior = roomInterior(document, roomId);
  return interior && digest(interiorKey(interior));
};

const browserStorage = (): JobStorage | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

export function createInteriorJobs(stores: EditorStores, editor: EditorActions, options: InteriorJobsOptions = {}) {
  const { endpoint = "/api/design/interior", storage = browserStorage, retryAfter = [4_000, 15_000], chatBusy = () => false, now = Date.now, lockWait = 3_000 } = options;
  const store = createStore<InteriorJobsState>(() => ({ jobs: {} }));
  const running = new Map<Id, AbortController>();
  let landing: ReturnType<typeof setTimeout> | null = null;

  const present = () => stores.documents.getState().history.present;
  const jobOf = (projectId: Id): InteriorJob | undefined => store.getState().jobs[projectId];
  /** The project on screen, once it has loaded. */
  const openId = () => (stores.session.getState().ready ? stores.project.getState().id : null);
  const onShow = (job: InteriorJob) => openId() === job.projectId && stores.project.getState().activePlanId === job.planId;

  function save(projectId: Id) {
    const job = jobOf(projectId);
    try {
      if (job) storage()?.setItem(keyOf(projectId), JSON.stringify(job));
      else storage()?.removeItem(keyOf(projectId));
    } catch {
      // Storage is full or blocked: it carries on, but a reload forgets it.
    }
  }
  function patch(projectId: Id, change: (job: InteriorJob) => Partial<InteriorJob>) {
    const job = jobOf(projectId);
    if (!job) return;
    store.setState((s) => ({ jobs: { ...s.jobs, [projectId]: { ...job, ...change(job) } } }));
    save(projectId);
  }
  const patchRoom = (projectId: Id, roomId: Id, change: Partial<JobRoom>) => patch(projectId, (job) => ({ rooms: job.rooms.map((r) => (r.id === roomId ? { ...r, ...change } : r)) }));

  /** Whether a room is still as it was when the job began; says so on the job when it isn't. */
  function untouched(job: InteriorJob, room: JobRoom): boolean {
    const contents = contentsOf(present(), room.id);
    if (contents === room.base) return true;
    patchRoom(job.projectId, room.id, { status: contents ? "changed" : "gone" });
    return false;
  }

  const wait = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      signal.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
    });

  /** `unreachable` is a failure every room would share if it lasts, but often doesn't: a laptop waking up, a server restarting, the page being reloaded. */
  async function request(body: RoomDesignRequest, signal: AbortSignal): Promise<RoomDesignReply & { unreachable?: boolean }> {
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) });
      const reply = (await response.json().catch(() => null)) as RoomDesignReply | null;
      return reply && typeof reply.ok === "boolean" ? reply : { ok: false, next: "retry", unreachable: true, message: `The AI couldn't be reached (${response.status}).` };
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") return { ok: false, next: "retry", message: "The AI took too long." };
      return { ok: false, next: "retry", unreachable: true, message: "The AI couldn't be reached. Is the app still running?" };
    }
  }

  async function designOne(projectId: Id, roomId: Id, signal: AbortSignal) {
    const job = jobOf(projectId)!;
    const room = job.rooms.find((r) => r.id === roomId)!;
    let facts = room.facts;
    if (onShow(job)) {
      // Already changed by hand, so there's no sense paying for a design of it.
      if (!untouched(job, room)) return;
      facts = roomFacts(present(), roomId) ?? facts;
    }
    patchRoom(projectId, roomId, { status: "working", facts, message: undefined });
    const soFar = job.rooms.flatMap((r) => (r.design && r.id !== roomId ? [designInShort(r.name, r.design)] : [])).slice(0, 12);
    for (let attempt = 0; ; attempt++) {
      const reply = await request({ wishes: job.wishes, style: job.style, room: facts, soFar }, signal);
      const still = jobOf(projectId)?.rooms.find((r) => r.id === roomId)?.status === "working";
      if (!still) return;
      if (signal.aborted) return patchRoom(projectId, roomId, { status: "waiting" });
      if (reply.ok) {
        patchRoom(projectId, roomId, { status: "ready", design: reply.design });
        return landSoon();
      }
      const spent = attempt >= retryAfter.length;
      if (reply.next === "stop" || (reply.unreachable && spent)) {
        patchRoom(projectId, roomId, { status: "waiting" });
        return halt(projectId, reply.message);
      }
      if (reply.next === "skip" || spent) return patchRoom(projectId, roomId, { status: "failed", message: reply.message });
      await wait(retryAfter[attempt], signal);
      if (signal.aborted) return patchRoom(projectId, roomId, { status: "waiting" });
    }
  }

  /** Stops asking; what's being asked for goes back in the queue. */
  function halt(projectId: Id, why: string) {
    patch(projectId, (job) => ({ stopped: why, rooms: job.rooms.map((r) => (r.status === "working" ? { ...r, status: "waiting" as const } : r)) }));
    running.get(projectId)?.abort();
    running.delete(projectId);
  }

  async function work(projectId: Id, signal: AbortSignal) {
    const inFlight = new Map<Id, Promise<void>>();
    while (!signal.aborted) {
      const job = jobOf(projectId);
      if (!job || job.stopped) break;
      const atOnce = job.rooms.some((r) => r.design) ? AT_ONCE : 1;
      const next = job.rooms.find((r) => r.status === "waiting" && !inFlight.has(r.id));
      if (next && inFlight.size < atOnce) {
        inFlight.set(next.id, designOne(projectId, next.id, signal).finally(() => inFlight.delete(next.id)));
        continue;
      }
      if (!inFlight.size) break;
      await Promise.race(inFlight.values());
    }
  }

  /** Works through a project's queue, unless this or another tab already is. */
  async function run(projectId: Id) {
    const job = jobOf(projectId);
    if (!job || job.stopped || running.has(projectId) || !job.rooms.some((r) => r.status === "waiting")) return;
    const controller = new AbortController();
    running.set(projectId, controller);
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    try {
      if (!locks) await work(projectId, controller.signal);
      else {
        // A page just reloaded, or a run just stopped, takes a moment to let go of it.
        const patience = AbortSignal.timeout(lockWait);
        let ours = false;
        await locks
          .request(keyOf(projectId), { signal: AbortSignal.any([controller.signal, patience]) }, () => {
            ours = true;
            return work(projectId, controller.signal);
          })
          .catch((error) => {
            if (ours) throw error;
            if (!controller.signal.aborted) halt(projectId, "This house is open in another tab, which is designing it.");
          });
      }
    } finally {
      if (running.get(projectId) === controller) running.delete(projectId);
    }
    // A room put back in the queue just as it ran dry.
    if (!controller.signal.aborted && jobOf(projectId)?.rooms.some((r) => r.status === "waiting")) return void run(projectId);
    landSoon();
  }

  /** What's keeping finished rooms out until the user does something. */
  function holdOf(job: InteriorJob): Hold {
    if (openId() !== job.projectId) return null;
    if (stores.project.getState().activePlanId !== job.planId) return "other-plan";
    // A new step would throw away what they could still redo.
    return stores.documents.getState().history.future.length || stores.session.getState().view3d.lookRedoDepth ? "undone" : null;
  }

  /** In the middle of something that would be lost or confused by the plan changing. */
  function busy(): boolean {
    const [documents, session] = [stores.documents.getState(), stores.session.getState()];
    return !!documents.preview || !!documents.staged || !!session.drag || session.readOnly || chatBusy();
  }

  /** The room the piece of furniture picked is in: someone's working on it. */
  function roomInHand(): Id | null {
    const { selection } = stores.session.getState();
    if (selection?.kind !== "furniture") return null;
    const level = editor.activeLevel();
    const item = level.furniture[selection.id];
    return item ? roomAtPoint(level, item.position) : null;
  }

  /** Puts finished rooms in the plan, each as one undo step. */
  function land(evenIfUndone = false) {
    const id = openId();
    const job = id ? jobOf(id) : undefined;
    if (!job) return;
    if (!stores.project.getState().plans.some((p) => p.id === job.planId)) {
      halt(job.projectId, "The plan it was for has been deleted.");
      return patch(job.projectId, (j) => ({ rooms: j.rooms.map((r) => (r.status === "waiting" || r.status === "ready" ? { ...r, status: "gone" as const } : r)) }));
    }
    const hold = holdOf(job);
    if (hold === "other-plan" || (hold === "undone" && !evenIfUndone) || busy()) return;
    const inHand = roomInHand();
    for (const room of job.rooms) {
      if (room.status !== "ready" || !room.design || room.id === inHand || !untouched(job, room)) continue;
      const plan = present();
      const result = roomDesignCommands(plan, room.id, room.design, newIdPrefix());
      // Tried on a copy first: a refusal is this room's problem, not a message over whatever the user is doing.
      const fits = result.ok && applyCommands(plan, result.commands);
      if (!result.ok || !fits || !editor.dispatchBatch(result.commands)) {
        patchRoom(job.projectId, room.id, { status: "failed", message: result.ok ? "It couldn't be put in the room as it is now." : result.message });
        continue;
      }
      patchRoom(job.projectId, room.id, { status: "in", before: roomInterior(plan, room.id)!, landed: contentsOf(present(), room.id)!, noSpace: result.noSpace });
    }
    tell(job.projectId);
  }

  function tell(projectId: Id) {
    const job = jobOf(projectId);
    if (!job || job.told || job.stopped || job.rooms.some((r) => r.status === "waiting" || r.status === "working" || r.status === "ready")) return;
    patch(projectId, () => ({ told: true }));
    const count = (status: JobRoomStatus) => job.rooms.filter((r) => r.status === status).length;
    const [done, changed, failed] = [count("in"), count("changed"), count("failed")];
    const rooms = (n: number) => `${n} room${n === 1 ? "" : "s"}`;
    const rest = [changed ? `I left ${rooms(changed)} you changed yourself.` : "", failed ? `${rooms(failed)} couldn't be done.` : ""].filter(Boolean).join(" ");
    editor.notify(done ? "success" : "info", `${done ? `The inside is designed: ${rooms(done)} done.` : "I've finished looking at the inside."}${rest ? ` ${rest}` : ""}`);
  }

  function landSoon() {
    if (landing !== null) return;
    landing = setTimeout(() => {
      landing = null;
      land();
    }, 0);
  }
  const landIfReady = () => {
    const id = openId();
    if (id && jobOf(id)?.rooms.some((r) => r.status === "ready")) landSoon();
  };
  stores.documents.subscribe(landIfReady);
  stores.session.subscribe((s, before) => {
    if (s.drag !== before.drag || s.selection !== before.selection || s.ready !== before.ready || s.readOnly !== before.readOnly || s.view3d !== before.view3d) landIfReady();
  });
  stores.project.subscribe((s, before) => {
    if (s.activePlanId !== before.activePlanId || s.plans !== before.plans) landIfReady();
  });

  const openJob = () => {
    const id = openId();
    return id ? jobOf(id) : undefined;
  };

  const actions = {
    store,

    /** Starts designing the whole house, or the rooms named. Says why not when it can't. */
    start({ wishes = "", roomIds }: { wishes?: string; roomIds?: readonly Id[] } = {}): { ok: true; rooms: number } | { ok: false; message: string } {
      const project = stores.project.getState();
      if (stores.session.getState().readOnly) return { ok: false, message: "Designing the inside works on a computer." };
      const last = jobOf(project.id);
      if (last && running.has(project.id)) return { ok: false, message: "I'm still designing the last rooms you asked for. Wait for them, or stop them from the top bar." };
      const plan = present();
      const rooms = roomsToDesign(plan, roomIds).flatMap(({ room }): JobRoom[] => {
        const facts = roomFacts(plan, room.id);
        return facts ? [{ id: room.id, name: room.name, status: "waiting", facts, base: contentsOf(plan, room.id)! }] : [];
      });
      if (!rooms.length) return { ok: false, message: "There's no room here that I can design." };
      const job: InteriorJob = { projectId: project.id, planId: project.activePlanId, wishes: wishes.trim().slice(0, 1000), style: project.appearance?.interiorStyle ?? null, startedAt: now(), rooms, stopped: null, told: false };
      store.setState((s) => ({ jobs: { ...s.jobs, [project.id]: job } }));
      save(project.id);
      void run(project.id);
      return { ok: true, rooms: rooms.length };
    },

    /** Picks up what was left when this project was last open. Call once it has loaded. */
    open(projectId: Id) {
      if (!jobOf(projectId)) {
        try {
          const saved = JSON.parse(storage()?.getItem(keyOf(projectId)) ?? "null") as InteriorJob | null;
          if (!saved || saved.projectId !== projectId || !Array.isArray(saved.rooms)) return;
          const left = saved.rooms.some((r) => r.status === "waiting" || r.status === "working");
          const old = left && now() - saved.startedAt > DAY_MS;
          const job: InteriorJob = { ...saved, rooms: saved.rooms.map((r) => (r.status === "working" ? { ...r, status: "waiting" } : r)), ...(old && !saved.stopped ? { stopped: "Paused since you were last here." } : {}) };
          store.setState((s) => ({ jobs: { ...s.jobs, [projectId]: job } }));
        } catch {
          return;
        }
      }
      void run(projectId);
      landSoon();
    },

    stop() {
      const job = openJob();
      if (job) halt(job.projectId, STOPPED_BY_USER);
    },

    /** Carries on after a stop, and asks again for rooms that failed. */
    carryOn() {
      const job = openJob();
      if (!job) return;
      patch(job.projectId, (j) => ({ stopped: null, told: false, rooms: j.rooms.map((r) => (r.status === "failed" ? { ...r, status: "waiting" as const, message: undefined } : r)) }));
      void run(job.projectId);
      landSoon();
    },

    /** Puts finished rooms in now, though it means what was undone can't be redone. */
    landNow: () => land(true),

    /** Designs a room the user has changed, or puts back in one they took out. */
    useAnyway(roomId: Id) {
      const job = openJob();
      const room = job?.rooms.find((r) => r.id === roomId);
      const base = contentsOf(present(), roomId);
      if (!job || !room || !base || !onShow(job)) return;
      // A bedroom's design is no use in what's now an office.
      const suits = !!room.design && roomInterior(present(), roomId)?.type === room.facts.type;
      patchRoom(job.projectId, roomId, { status: suits ? "ready" : "waiting", base, ...(suits ? {} : { design: undefined }) });
      if (suits) return land(true);
      patch(job.projectId, () => ({ stopped: null, told: false }));
      void run(job.projectId);
    },

    /** Puts rooms back as they were before the AI designed them, as one undo step. Rooms changed since are left. */
    putBack(roomIds?: readonly Id[]): boolean {
      const job = openJob();
      if (!job || !onShow(job)) return false;
      const plan = present();
      const wanted = job.rooms.filter((r) => r.before && (!roomIds || roomIds.includes(r.id)) && actions.statusOf(r, plan) === "in");
      const rooms = wanted.filter((r) => contentsOf(plan, r.id) === r.landed);
      const kept = wanted.filter((r) => !rooms.includes(r));
      const done = rooms.length > 0 && editor.dispatchBatch(rooms.flatMap((r) => interiorCommands(plan, r.id, r.before!) ?? []));
      if (done) patch(job.projectId, (j) => ({ rooms: j.rooms.map((r) => (rooms.some((x) => x.id === r.id) ? { ...r, status: "out" as const } : r)) }));
      if (kept.length) editor.notify("info", `You've changed ${kept.map((r) => r.name).join(", ")} since, so I left ${kept.length === 1 ? "it" : "them"} as ${kept.length === 1 ? "it is" : "they are"}.`);
      return done;
    },

    /** Forgets the job on screen. What it did stays. */
    dismiss() {
      const job = openJob();
      if (!job) return;
      running.get(job.projectId)?.abort();
      running.delete(job.projectId);
      store.setState((s) => ({ jobs: Object.fromEntries(Object.entries(s.jobs).filter(([id]) => id !== job.projectId)) }));
      save(job.projectId);
    },

    holdOf,
    isRunning: (projectId: Id) => running.has(projectId),
    /** Where a room stands on the plan as it is, so the editor's own undo and redo agree. */
    statusOf(room: JobRoom, plan: PlanDocument): JobRoomStatus {
      if ((room.status !== "in" && room.status !== "out") || !room.before) return room.status;
      const contents = contentsOf(plan, room.id);
      if (contents === room.landed) return "in";
      return contents === digest(interiorKey(room.before)) ? "out" : room.status;
    },
    /** For the chat to call when a turn ends, which finished rooms wait for. */
    nudge: landIfReady,
  };
  return actions;
}

export type InteriorJobs = ReturnType<typeof createInteriorJobs>;
