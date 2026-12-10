import { defineConfig } from "vitest/config";
import { lingui } from "@lingui/vite-plugin";

// Standalone test config (kept separate from vite.config.ts so the Tauri
// dev/build pipeline never pulls in the test runner). jsdom gives store/UI
// tests a `window`; pure-function tests don't need it but it's harmless.
export default defineConfig({
  plugins: [lingui({ macroTransform: true })],
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["src/test/setup.ts"],
  },
});
