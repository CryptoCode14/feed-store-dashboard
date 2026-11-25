import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// tsconfig sets jsx: preserve (Next.js needs it), so the react plugin
// transforms JSX in tests. Vitest 5 defaults to oxc and ignores esbuild
// jsx options, which is why the esbuild-only attempt failed.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    setupFiles: ["./tests/setup.ts"],
    globals: false,
    // Only the vitest suites. tests/voice-parser.test.ts is a node:test
    // file and runs with `node --test`, not vitest.
    include: ["components/**/*.test.{ts,tsx}", "lib/**/*.test.{ts,tsx}"],
  },
});
