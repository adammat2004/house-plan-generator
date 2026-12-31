import type { Rect } from "./vector";

/**
 * Every largest rectangle on the grid of the given lines whose cells are all
 * inside: none can grow by a row or column and stay inside.
 */
export function maximalRects(xs: readonly number[], ys: readonly number[], inside: (x: number, y: number) => boolean): Rect[] {
  const nx = xs.length - 1;
  const ny = ys.length - 1;
  const cell: boolean[][] = [];
  for (let i = 0; i < nx; i++) {
    cell.push([]);
    for (let j = 0; j < ny; j++) cell[i].push(inside((xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2));
  }
  // Prefix sums, so "every cell in this block is inside" is constant time.
  const sum: number[][] = Array.from({ length: nx + 1 }, () => new Array<number>(ny + 1).fill(0));
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) sum[i + 1][j + 1] = sum[i][j + 1] + sum[i + 1][j] - sum[i][j] + (cell[i][j] ? 1 : 0);
  const full = (i0: number, i1: number, j0: number, j1: number) =>
    i0 >= 0 && j0 >= 0 && i1 <= nx && j1 <= ny && sum[i1][j1] - sum[i0][j1] - sum[i1][j0] + sum[i0][j0] === (i1 - i0) * (j1 - j0);
  const out: Rect[] = [];
  for (let i0 = 0; i0 < nx; i0++)
    for (let i1 = i0 + 1; i1 <= nx; i1++)
      for (let j0 = 0; j0 < ny; j0++)
        for (let j1 = j0 + 1; j1 <= ny; j1++) {
          if (!full(i0, i1, j0, j1)) break;
          if (full(i0 - 1, i1, j0, j1) || full(i0, i1 + 1, j0, j1) || full(i0, i1, j0 - 1, j1) || full(i0, i1, j0, j1 + 1)) continue;
          out.push({ minX: xs[i0], maxX: xs[i1], minY: ys[j0], maxY: ys[j1] });
        }
  return out;
}
