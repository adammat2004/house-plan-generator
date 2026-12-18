import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { Sketch } from "../../rendering/three/viewer";

/**
 * Drawing on the house in Exterior: while it's on, a drag on a wall marks
 * out a rectangle there, and the rectangle waits for a choice of what goes
 * in it (a window or door of exactly that size, a porch, a chimney, or a
 * request to the assistant).
 */
export const drawStore = createStore<{ drawing: boolean; sketch: Sketch | null }>(() => ({ drawing: false, sketch: null }));

export const useDrawing = () => useStore(drawStore, (s) => s.drawing);
export const useSketch = () => useStore(drawStore, (s) => s.sketch);

export const setDrawing = (drawing: boolean) => drawStore.setState({ drawing, sketch: null });
export const setSketch = (sketch: Sketch | null) => drawStore.setState({ sketch });
