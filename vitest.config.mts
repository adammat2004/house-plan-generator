import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** Tests with time limits. */
const TIMED = [
  "tests/design/{auto,placement,roomOptionsTiming,storeys,zones}.test.ts",
  "tests/geometry/{partition,performance,wallCut}.test.ts",
];

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    // The layout-search tests sweep many outlines and take 5-20 s on a loaded runner.
    testTimeout: 30_000,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["tests/{geometry,commands,persistence,editor,design,furniture,server,home,agent}/**/*.test.ts"],
          exclude: ["**/node_modules/**", ...TIMED],
          sequence: { groupOrder: 0 },
        },
      },
      {
        // One at a time, once the rest are done: sharing the processor with other files, they measure those too.
        extends: true,
        test: { name: "timed", include: TIMED, fileParallelism: false, sequence: { groupOrder: 1 } },
      },
    ],
  },
});
