import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Vitest runs with globals: false, so @testing-library/react cannot
// register its own auto-cleanup (it needs a global afterEach). Without
// this, one test's mounted tree stays in the document and the next test
// finds duplicate buttons.
afterEach(() => {
  cleanup();
});
