import { afterEach, describe, expect, it, vi } from "vitest";
import type { RoomDesignRequest } from "@/domain/interior/designRequest";
import { mergeInteriors } from "@/domain/interior/mergeInteriors";
import { roomDesignCommands, roomFacts, roomsToDesign, type RoomDesign } from "@/domain/interior/roomDesign";
import { applyCommands } from "@/domain/interior";
import { furnitureInRoom } from "@/domain/furniture/layout";
import { supportOf } from "@/domain/furniture/mounts";
import { createInteriorJobs, type JobStorage } from "@/editor/state/interiorJobs";
import { createEditorActions, createEditorStores } from "@/editor/state/stores";
import { addWall, apply, level, newHouse, rooms } from "../helpers";

const DESIGN: RoomDesign = { style: "cosy", walls: "forest", floor: { material: "boards", tone: "dark" }, fittings: [], looks: [{ kind: "bed_double", design: null, colour: "navy", worktop: null }], extras: [{ kind: "plant", count: 1, design: null, colour: null, worktop: null }], leaveOut: ["bedside_table"], note: "A snug green room." };

function threeRooms() {
  let doc = newHouse(8, 14);
  doc = addWall(doc, "a", [0.15, 5], [7.85, 5]);
  doc = addWall(doc, "b", [0.15, 9.5], [7.85, 9.5]);
  const ids = rooms(doc).map((r) => r.id);
  for (const [i, type] of (["living", "bedroom", "bedroom"] as const).entries()) doc = apply(doc, { type: "updateRoom", roomId: ids[i], changes: { type, name: `${type} ${i}` } });
  return { doc, ids };
}

const memory = (): JobStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) };
};

let projects = 0;
function setup(storage = memory(), from = threeRooms()) {
  const stores = createEditorStores(from.doc);
  const editor = createEditorActions(stores);
  // Its own project, so a test that fails doesn't keep the lock from the next.
  stores.project.setState({ id: `project-${++projects}` });
  stores.session.setState({ ready: true });
  const chat = { busy: false };
  const jobs = createInteriorJobs(stores, editor, { storage: () => storage, retryAfter: [1, 1], lockWait: 200, chatBusy: () => chat.busy });
  const present = () => stores.documents.getState().history.present;
  const job = () => jobs.store.getState().jobs[stores.project.getState().id];
  const statuses = () => job().rooms.map((r) => r.status);
  return { ...from, stores, editor, jobs, present, job, statuses, chat, storage };
}

/** A server whose answers are let go one at a time. */
function server(answer: (body: RoomDesignRequest, n: number) => unknown = () => ({ ok: true, design: DESIGN })) {
  const asked: RoomDesignRequest[] = [];
  const waiting: Array<() => void> = [];
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as RoomDesignRequest;
    asked.push(body);
    const n = asked.length;
    return new Promise<Response>((resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(new DOMException("stopped", "AbortError")));
      waiting.push(() => resolve(Response.json(answer(body, n))));
    });
  });
  const settle = () => new Promise((r) => setTimeout(r, 15));
  return {
    asked,
    settle,
    async release(n = Infinity) {
      // The browser's lock on the queue takes a moment to be given.
      if (!waiting.length) await settle();
      for (const go of waiting.splice(0, n)) go();
      await settle();
    },
    async finish() {
      await settle();
      while (waiting.length) await this.release();
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("designing rooms in the background", () => {
  it("does the living room first, then the rest together, telling them what it chose", async () => {
    const s = setup();
    const ai = server();
    expect(s.jobs.start({ wishes: "green and snug" })).toEqual({ ok: true, rooms: 3 });
    await ai.settle();
    expect(ai.asked.map((a) => a.room.type)).toEqual(["living"]);
    expect(ai.asked[0].wishes).toBe("green and snug");
    await ai.release();
    expect(ai.asked).toHaveLength(3);
    expect(ai.asked[1].soFar[0]).toContain("cosy, forest walls");
    // The first is in the plan while the others are still being designed.
    expect(s.statuses()).toEqual(["in", "working", "working"]);
    expect(level(s.present()).rooms[s.ids[0]].wallColour).toBe("forest");
    await ai.finish();
    expect(s.statuses()).toEqual(["in", "in", "in"]);
    const bedroom = furnitureInRoom(level(s.present()), s.ids[1]);
    expect(bedroom.find((f) => f.kind === "bed_double")?.colour).toBe("navy");
    expect(bedroom.some((f) => f.kind === "bedside_table")).toBe(false);
    // What stood on the tables left out isn't left in the air.
    for (const lamp of bedroom.filter((f) => f.kind === "table_lamp")) expect(supportOf(bedroom, lamp)).toBeTruthy();
    expect(s.stores.documents.getState().notice?.message).toBe("The inside is designed: 3 rooms done.");
  });

  it("keeps edits made meanwhile, and leaves a room the user changed until they say", async () => {
    const s = setup();
    const ai = server();
    s.jobs.start();
    await ai.release();
    await ai.settle();
    const busy = s.job().rooms.at(-1)!.id;
    s.editor.dispatch({ type: "updateRoom", roomId: busy, changes: { wallColour: "sky" } });
    s.editor.dispatch({ type: "updateRoom", roomId: s.ids[0], changes: { name: "Snug" } });
    await ai.finish();
    const changed = s.job().rooms.find((r) => r.id === busy)!;
    expect(changed.status).toBe("changed");
    expect(level(s.present()).rooms[busy].wallColour).toBe("sky");
    expect(level(s.present()).rooms[s.ids[0]]).toMatchObject({ name: "Snug", wallColour: "forest" });
    s.jobs.useAnyway(busy);
    expect(level(s.present()).rooms[busy].wallColour).toBe("forest");
  });

  it("lays the room out on the walls as they are when it lands", async () => {
    const s = setup();
    const ai = server();
    s.jobs.start({ roomIds: [s.ids[2]] });
    await ai.settle();
    s.editor.dispatch({ type: "moveWall", wallId: "b", delta: 1 } as never);
    const area = rooms(s.present()).find((r) => r.id === s.ids[2])!.clearArea;
    await ai.finish();
    expect(area).not.toBe(rooms(s.doc).find((r) => r.id === s.ids[2])!.clearArea);
    expect(s.statuses()).toEqual(["in"]);
    expect(furnitureInRoom(level(s.present()), s.ids[2]).length).toBe(Object.keys(level(s.present()).furniture).length);
  });

  it("waits for a drag, a chat turn and a piece in hand, and holds after an undo", async () => {
    const s = setup();
    const ai = server();
    s.editor.dispatch({ type: "updateRoom", roomId: s.ids[1], changes: { name: "Nursery" } });
    s.editor.undo();
    s.chat.busy = true;
    s.jobs.start({ roomIds: [s.ids[0]] });
    await ai.finish();
    expect(s.statuses()).toEqual(["ready"]);
    s.chat.busy = false;
    s.jobs.nudge();
    await ai.settle();
    // Going in now would lose the redo.
    expect(s.statuses()).toEqual(["ready"]);
    expect(s.jobs.holdOf(s.job())).toBe("undone");
    s.editor.redo();
    s.stores.session.setState({ drag: "drag-wall" });
    await ai.settle();
    expect(s.statuses()).toEqual(["ready"]);
    s.stores.session.setState({ drag: null });
    await ai.settle();
    expect(s.statuses()).toEqual(["in"]);
    expect(level(s.present()).rooms[s.ids[1]].name).toBe("Nursery");
  });

  it("agrees with undo, and puts a room back after other edits", async () => {
    const s = setup();
    const ai = server();
    s.jobs.start({ roomIds: [s.ids[0]] });
    await ai.finish();
    const room = () => s.job().rooms[0];
    s.editor.undo();
    expect(s.jobs.statusOf(room(), s.present())).toBe("out");
    s.editor.redo();
    expect(s.jobs.statusOf(room(), s.present())).toBe("in");
    s.editor.dispatch({ type: "updateRoom", roomId: s.ids[1], changes: { wallColour: "sky" } });
    expect(s.jobs.putBack()).toBe(true);
    expect(level(s.present()).rooms[s.ids[0]].wallColour).toBeUndefined();
    expect(Object.keys(level(s.present()).furniture)).toEqual([]);
    expect(level(s.present()).rooms[s.ids[1]].wallColour).toBe("sky");
    s.jobs.useAnyway(s.ids[0]);
    expect(level(s.present()).rooms[s.ids[0]].wallColour).toBe("forest");
  });

  it("carries on after a reload, asking only for the rooms it hasn't got", async () => {
    const first = setup();
    const ai = server();
    first.jobs.start({ wishes: "snug" });
    await ai.release();
    await ai.release(1);
    const saved = first.present();
    expect(first.statuses().filter((x) => x === "in")).toHaveLength(2);
    const storage = memory();
    storage.data = first.storage.data;
    for (const [k, v] of first.storage.data) storage.setItem(k, v);
    first.jobs.stop();
    const again = server();
    const second = setup(storage, { doc: saved, ids: first.ids });
    second.stores.project.setState({ id: first.stores.project.getState().id, activePlanId: first.stores.project.getState().activePlanId, plans: first.stores.project.getState().plans });
    second.jobs.open(first.stores.project.getState().id);
    await again.finish();
    expect(again.asked).toHaveLength(1);
    expect(again.asked[0].wishes).toBe("snug");
    expect(second.statuses()).toEqual(["in", "in", "in"]);
  });

  it("waits a moment for the last run to let go, and leaves the rooms to another tab that doesn't", async () => {
    let held = Promise.resolve();
    vi.stubGlobal("navigator", {
      locks: {
        request: (_name: string, { signal }: { signal: AbortSignal }, go: () => Promise<void>) =>
          new Promise<void>((resolve, reject) => {
            signal.addEventListener("abort", () => reject(signal.reason));
            void held.then(() => (signal.aborted ? undefined : go().then(resolve, reject)));
          }),
      },
    });
    const ai = server();
    held = new Promise((r) => setTimeout(r, 5));
    const soon = setup();
    soon.jobs.start();
    await ai.finish();
    expect(soon.statuses()).toEqual(["in", "in", "in"]);

    held = new Promise(() => {});
    const other = setup();
    const before = ai.asked.length;
    other.jobs.start();
    await vi.waitFor(() => expect(other.job().stopped).toContain("another tab"));
    expect(ai.asked).toHaveLength(before);
  });

  it("tries a busy AI again, skips a room that fails, and stops when every room would", async () => {
    const s = setup();
    const ai = server((_, n) => (n === 1 ? { ok: false, next: "retry", message: "The AI is busy." } : n === 2 ? { ok: false, next: "skip", message: "No." } : n === 3 ? { ok: true, design: DESIGN } : { ok: false, next: "stop", message: "Out of credit." }));
    s.jobs.start();
    await ai.finish();
    expect(ai.asked.slice(0, 2).map((a) => a.room.id)).toEqual([s.ids[0], s.ids[0]]);
    expect(s.statuses().sort()).toEqual(["failed", "in", "waiting"]);
    expect(s.job().stopped).toBe("Out of credit.");
    const better = server();
    s.jobs.carryOn();
    await better.finish();
    expect(s.statuses()).toEqual(["in", "in", "in"]);
  });

  it("doesn't give up when the server drops out for a moment, and pauses when it stays away", async () => {
    const s = setup();
    let up = false;
    let tries = 0;
    vi.stubGlobal("fetch", async () => {
      if (!up && ++tries !== 2) throw new TypeError("Failed to fetch");
      return Response.json({ ok: true, design: DESIGN });
    });
    const settle = () => new Promise((r) => setTimeout(r, 60));
    s.jobs.start({ roomIds: [s.ids[0]] });
    await settle();
    expect(s.statuses()).toEqual(["in"]);
    s.jobs.start({ roomIds: [s.ids[1]] });
    await settle();
    expect(s.statuses()).toEqual(["waiting"]);
    expect(s.job().stopped).toContain("couldn't be reached");
    up = true;
    s.jobs.carryOn();
    await settle();
    expect(s.statuses()).toEqual(["in"]);
  });

  it("goes on with another project open, and puts the rooms in when it's back", async () => {
    const s = setup();
    const ai = server();
    const mine = s.stores.project.getState();
    s.jobs.start();
    await ai.settle();
    s.stores.project.setState({ id: "other", activePlanId: "other-plan" });
    await ai.finish();
    expect(s.jobs.store.getState().jobs[mine.id].rooms.map((r) => r.status)).toEqual(["ready", "ready", "ready"]);
    expect(s.present()).toBe(s.doc);
    s.stores.project.setState({ id: mine.id, activePlanId: mine.activePlanId });
    await ai.settle();
    expect(s.statuses()).toEqual(["in", "in", "in"]);
  });

  it("stops when asked and keeps what's done", async () => {
    const s = setup();
    const ai = server();
    s.jobs.start();
    await ai.release();
    await ai.settle();
    s.jobs.stop();
    await ai.settle();
    expect(s.statuses()).toEqual(["in", "waiting", "waiting"]);
    expect(s.job().stopped).toBeTruthy();
  });
});

describe("a room's design", () => {
  it("leaves pinned rooms out and tells the AI no positions", () => {
    const { doc, ids } = threeRooms();
    const pinned = apply(doc, { type: "updateRoom", roomId: ids[1], changes: { locked: true } });
    expect(roomsToDesign(pinned).map((r) => r.room.id)).not.toContain(ids[1]);
    const facts = roomFacts(doc, ids[0])!;
    expect(facts.usual).toContain("sofa_3");
    expect(JSON.stringify(facts)).not.toMatch(/"x":|"y":/);
  });
});

describe("mergeInteriors", () => {
  it("puts a change to one room together with an edit to another, and refuses what clashes", () => {
    const { doc, ids } = threeRooms();
    const made = roomDesignCommands(doc, ids[0], DESIGN, "m");
    if (!made.ok) throw new Error(made.message);
    const changed = applyCommands(doc, made.commands)!;
    const elsewhere = apply(doc, { type: "updateRoom", roomId: ids[1], changes: { wallColour: "sky" } });
    const merged = applyCommands(elsewhere, mergeInteriors(doc, changed, elsewhere)!.commands)!;
    expect(level(merged).rooms[ids[0]].wallColour).toBe("forest");
    expect(level(merged).rooms[ids[1]].wallColour).toBe("sky");
    const sameRoom = apply(doc, { type: "updateRoom", roomId: ids[0], changes: { wallColour: "sky" } });
    expect(mergeInteriors(doc, changed, sameRoom)).toBeNull();
    // A change to walls can't be put together this way.
    expect(mergeInteriors(doc, addWall(doc, "c", [4, 0.15], [4, 5]), elsewhere)).toBeNull();
  });
});
