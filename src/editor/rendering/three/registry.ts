import type { HouseViewer } from "./viewer";

/**
 * The mounted 3D viewer, so chrome outside it (the export menu) can use it
 * without importing three.js. Type-only imports keep this module light.
 */
let current: HouseViewer | null = null;
let waiting: Array<() => void> = [];

export function registerViewer(viewer: HouseViewer | null) {
  current = viewer;
  if (viewer) {
    const ready = waiting;
    waiting = [];
    // A frame later, so the first picture is drawn.
    requestAnimationFrame(() => requestAnimationFrame(() => ready.forEach((resolve) => resolve())));
  }
}

/** Resolves once a 3D viewer is on the page (at once if one is), or false after `timeout` ms. */
export function whenViewerReady(timeout = 8000): Promise<boolean> {
  if (current) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      waiting = waiting.filter((w) => w !== done);
      resolve(false);
    }, timeout);
    waiting.push(done);
  });
}

/** Resolves once the viewer's furniture models are drawn (at once if there's no viewer). */
export function whenFurnitureReady(): Promise<void> {
  return current?.furnitureReady() ?? Promise.resolve();
}

/** How many pieces the viewer draws from library models and from boxes, or null with no viewer. */
export function furnitureStats3d(): { models: number; boxes: number } | null {
  return current?.furnitureStats() ?? null;
}

export function snapshot3d(): string | null {
  return current?.snapshot() ?? null;
}

export function exportModel(): Promise<Blob> | null {
  return current?.exportGlb() ?? null;
}

/** Shows where a new porch, chimney or dormer would land under the pointer; null when it isn't over the house. */
export function previewPart(...args: Parameters<HouseViewer["previewPart"]>): ReturnType<HouseViewer["previewPart"]> {
  return current?.previewPart(...args) ?? null;
}

/** Where on the page a porch, chimney or dormer can be grabbed, for tests; null if it isn't in view. */
export function partOnScreen(id: string): { x: number; y: number } | null {
  return current?.partOnScreen(id) ?? null;
}

/** Aims the 3D camera, for tests and close-up screenshots; false with no viewer. */
export function lookFrom3d(eye: { x: number; y: number; z: number }, at: { x: number; y: number; z: number }): boolean {
  current?.lookFrom(eye, at);
  return !!current;
}

/** Brings the handles of what's picked in the garden into the clear part of the view. */
export function reveal3d() {
  current?.reveal();
}

/** Turns the outside view a quarter of the way round the house. */
export function turn3d(way: 1 | -1) {
  current?.turn(way);
}

/** Turns the outside view with the plot, once the house has been turned clockwise on it. */
export function spin3d(degrees: number) {
  current?.spin(degrees);
}

/** Looks down on the whole plot. */
export function showPlot3d() {
  current?.showPlot();
}

/** Goes round to the first of these walls, unless the view shows one already. */
export function faceWalls3d(walls: readonly string[]) {
  current?.faceWalls(walls);
}

export function endPartPreview() {
  current?.endPreview();
}

/** Shows a rectangle marked out on a wall, or hides it with null. */
export function showMark3d(...args: Parameters<HouseViewer["showMark"]>) {
  current?.showMark(...args);
}

/** Where on the page a point on a wall's outside face shows, for tests; null if it isn't in view. */
export function wallPointOnScreen(...args: Parameters<HouseViewer["wallPointOnScreen"]>): ReturnType<HouseViewer["wallPointOnScreen"]> {
  return current?.wallPointOnScreen(...args) ?? null;
}

/** Where on the page a handle of the picked extension is, for tests; null when none is picked. */
export function handleOnScreen(...args: Parameters<HouseViewer["handleOnScreen"]>): ReturnType<HouseViewer["handleOnScreen"]> {
  return current?.handleOnScreen(...args) ?? null;
}

/** Which way the 3D view looks, in quarter turns anticlockwise from up the plan. */
export function facing3d(): 0 | 1 | 2 | 3 {
  return current?.facing() ?? 0;
}

/** Where on the page a click in the room stood in would land on this, for tests; null if it isn't in view. */
export function insideOnScreen(...args: Parameters<HouseViewer["insideOnScreen"]>): ReturnType<HouseViewer["insideOnScreen"]> {
  return current?.insideOnScreen(...args) ?? null;
}
