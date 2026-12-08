import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./"),
    },
  },
  test: {
    environment: "node",
    testTimeout: 120000,
    hookTimeout: 120000,
    // Test files share nothing, but run them sequentially anyway: each
    // file boots its own in-memory MongoDB and the runs stay deterministic.
    sequence: { concurrent: false },
  },
});
